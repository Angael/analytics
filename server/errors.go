package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Error tracking: app exceptions (kind 0) and user feedback reports (kind 1), sent to POST /x.
//
// Rows keep only the fields the dashboard filters and groups by as columns (interned like `ev`).
// Everything else (stack, comment, breadcrumbs, context) goes into `data`: a gzip-compressed
// url-encoded blob, decoded only when an error is opened. Screenshots live in `shot`.
const errSchema = `
CREATE TABLE IF NOT EXISTS err (
	id INTEGER PRIMARY KEY,
	ts INTEGER NOT NULL,
	site INTEGER NOT NULL,
	kind INTEGER NOT NULL,
	grp INTEGER NOT NULL,
	msg INTEGER,
	path INTEGER,
	ver INTEGER,
	usr INTEGER,
	visitor INTEGER NOT NULL,
	country TEXT,
	device INTEGER NOT NULL,
	browser INTEGER NOT NULL,
	os INTEGER NOT NULL,
	shot INTEGER,
	seen INTEGER NOT NULL DEFAULT 0,
	data BLOB
);
CREATE INDEX IF NOT EXISTS err_site_ts ON err(site, ts);
CREATE INDEX IF NOT EXISTS err_site_grp ON err(site, grp, ts);
CREATE TABLE IF NOT EXISTS shot (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, mime TEXT NOT NULL, img BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS err_ignore (site INTEGER NOT NULL, grp INTEGER NOT NULL, PRIMARY KEY (site, grp));
`

const (
	kindException = 0
	kindReport    = 1

	maxShotBytes = 1500 << 10 // client sends ≤720p WebP/JPEG, typically 30-150 KB
	maxErrBody   = 64 << 10   // exceptions (sendBeacon caps at 64 KB anyway)
)

// Fields kept in the compressed `data` blob, with their max lengths.
var errDataFields = map[string]int{
	"y":   64,    // error type, e.g. TypeError
	"st":  16384, // stack
	"src": 16,    // onerror | promise | manual | react | console
	"c":   5000,  // user comment
	"em":  254,   // reporter's contact email (optional)
	"b":   4096,  // breadcrumbs, newline separated
	"vp":  16,    // viewport WxH
	"dpr": 8,
	"l":   35,   // navigator.language
	"on":  1,    // navigator.onLine
	"t":   12,   // ms since page load
	"x":   1024, // extra props, url-encoded
	"ref": 128,  // referrer host
}

// Noise that is never worth storing. The client drops these too; the server list catches old clients.
var noiseRe = regexp.MustCompile(`(?i)^(uncaught )?(script error\.?|resizeobserver loop|non-error promise rejection captured|.*\b(top\.GLOBALS|__gCrWeb|instantSearchSDKJSBridgeClearHighlight|webkit\.messageHandlers|zaloJSV2|ceCurrentVideo|ucbrowser)\b)`)
var extensionRe = regexp.MustCompile(`(chrome|moz|safari|safari-web|ms-browser)-extension://|webkit-masked-url://`)

func isNoise(msg, stack string) bool {
	if noiseRe.MatchString(msg) {
		return true
	}
	// Thrown by a browser extension: the top frame lives in the extension, not the app.
	for _, line := range strings.Split(stack, "\n") {
		if l := strings.TrimSpace(line); l != "" && frameRe.MatchString(l) {
			return extensionRe.MatchString(l)
		}
	}
	return false
}

type errIngest struct {
	*ingest
	lim *limiter
}

// ServeHTTP accepts an exception (url-encoded text/plain, via sendBeacon) or a feedback report
// (multipart/form-data with an optional `img` screenshot). Both are CORS "simple" requests.
// Fields: see errDataFields plus s=site k=x|r m=message p=path v=version u=user id w=screen width.
func (in *errIngest) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "POST")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	ua := r.UserAgent()
	if isBot(ua) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	ip := clientIP(r)

	var q url.Values
	var img []byte
	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		r.Body = http.MaxBytesReader(w, r.Body, maxShotBytes+128<<10)
		if err := r.ParseMultipartForm(maxShotBytes + 128<<10); err != nil {
			http.Error(w, "bad request", http.StatusRequestEntityTooLarge)
			return
		}
		q = r.MultipartForm.Value
		if fh := r.MultipartForm.File["img"]; len(fh) > 0 {
			b, err := readPart(fh[0])
			if err != nil {
				http.Error(w, "bad image", http.StatusBadRequest)
				return
			}
			img = b
		}
	} else {
		b, err := io.ReadAll(io.LimitReader(r.Body, maxErrBody))
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		q, _ = url.ParseQuery(string(b))
	}

	site := clip(q.Get("s"), 64)
	if site == "" || (in.sites != nil && !in.sites[site]) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	kind := kindException
	if q.Get("k") == "r" {
		kind = kindReport
	}
	msg := clip(q.Get("m"), 1024)
	stack := clip(q.Get("st"), errDataFields["st"])
	comment := clip(q.Get("c"), errDataFields["c"])
	if kind == kindException && (msg == "" || isNoise(msg, stack)) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if kind == kindReport && comment == "" && img == nil {
		http.Error(w, "empty report", http.StatusBadRequest)
		return
	}
	// Separate budgets: a crash loop must never eat the budget for a user's report.
	if !in.lim.allow(ip, kind) {
		http.Error(w, "rate limited", http.StatusTooManyRequests)
		return
	}

	var mime string
	if img != nil {
		if mime = imageType(img); mime == "" {
			http.Error(w, "bad image", http.StatusBadRequest)
			return
		}
	}

	e := errEvent{
		ts:   time.Now().Unix(),
		site: site, kind: kind, msg: msg,
		path: clip(q.Get("p"), 512), ver: clip(q.Get("v"), 32), usr: clip(q.Get("u"), 128),
		img: img, mime: mime,
	}
	if msg != "" {
		e.grp = fingerprint(kind, clip(q.Get("y"), 64), msg, stack)
	}
	data := url.Values{"ua": {clip(ua, 512)}}
	for k, n := range errDataFields {
		if v := clip(q.Get(k), n); v != "" {
			data.Set(k, v)
		}
	}
	if v := data.Get("ref"); v != "" {
		data.Set("ref", refHost(v))
	}
	e.data = gz(data.Encode())
	e.browser, e.os, e.device = parseUA(ua, atoiDef(q.Get("w"), 0))
	e.country = strings.ToUpper(clip(r.Header.Get("CF-IPCountry"), 2))
	if e.country == "XX" || e.country == "T1" {
		e.country = ""
	}
	v, err := in.visitor(ip, ua, site)
	if err != nil {
		log.Println("salt:", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	e.visitor = v
	if err := in.st.insertErr(e); err != nil {
		log.Println("insert err:", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func readPart(fh *multipart.FileHeader) ([]byte, error) {
	if fh.Size > maxShotBytes {
		return nil, errors.New("too large")
	}
	f, err := fh.Open()
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, maxShotBytes+1))
}

// imageType sniffs the magic bytes; only WebP and JPEG (Safari can't encode WebP) are accepted.
func imageType(b []byte) string {
	switch {
	case len(b) > 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return "image/webp"
	case len(b) > 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF:
		return "image/jpeg"
	}
	return ""
}

var (
	frameRe   = regexp.MustCompile(`(^at |@|\.(m?js|ts|tsx|jsx)\b|:\d+:\d+)`)
	lineColRe = regexp.MustCompile(`:\d+(:\d+)?\)?$`)
	originRe  = regexp.MustCompile(`[a-z][a-z0-9+.-]*://[^/\s)]*`)
	hashRe    = regexp.MustCompile(`[-.][A-Za-z0-9_]{6,12}(\.m?js)`)
	queryRe   = regexp.MustCompile(`\?[^\s):]*`)
	numRe     = regexp.MustCompile(`\b(0x)?[0-9a-fA-F]{8,}\b|\d+`)
	quotedRe  = regexp.MustCompile(`"[^"]{12,}"|'[^']{12,}'`)
)

// fingerprint groups the same error across users and deploys: type + normalized message +
// the top 3 stack frames with line/column numbers, origins, query strings and bundle hashes removed.
func fingerprint(kind int, typ, msg, stack string) int64 {
	h := sha256.New()
	io.WriteString(h, string(rune('0'+kind))+"\x00"+typ+"\x00"+normMsg(msg))
	n := 0
	for _, line := range strings.Split(stack, "\n") {
		l := strings.TrimSpace(line)
		if l == "" || !frameRe.MatchString(l) {
			continue
		}
		l = lineColRe.ReplaceAllString(l, "")
		l = originRe.ReplaceAllString(l, "")
		l = queryRe.ReplaceAllString(l, "")
		l = hashRe.ReplaceAllString(l, "$1")
		io.WriteString(h, "\x00"+l)
		if n++; n == 3 {
			break
		}
	}
	v := int64(binary.BigEndian.Uint64(h.Sum(nil)[:8]) >> 1) // positive, and never 0 in practice
	if v == 0 {
		v = 1
	}
	return v
}

func normMsg(m string) string {
	m = originRe.ReplaceAllString(m, "<url>")
	m = quotedRe.ReplaceAllString(m, `"…"`)
	return numRe.ReplaceAllString(m, "N")
}

func gz(s string) []byte {
	var b bytes.Buffer
	z, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
	io.WriteString(z, s)
	z.Close()
	return b.Bytes()
}

func ungz(b []byte) url.Values {
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return url.Values{}
	}
	s, _ := io.ReadAll(io.LimitReader(z, 1<<20))
	v, _ := url.ParseQuery(string(s))
	return v
}

type errEvent struct {
	ts                  int64
	site                string
	kind                int
	grp                 int64
	msg, path, ver, usr string
	visitor             int64
	country             string
	device, browser, os int
	img                 []byte
	mime                string
	data                []byte
}

func (s *store) insertErr(e errEvent) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var siteID int64
	if siteID, err = s.intern(tx, e.site); err != nil {
		return err
	}
	if e.grp != 0 {
		var n int
		tx.QueryRow(`SELECT count(*) FROM err_ignore WHERE site = ? AND grp = ?`, siteID, e.grp).Scan(&n)
		if n > 0 && e.kind == kindException {
			return nil // muted from the dashboard
		}
	}
	ids := [4]any{}
	for i, v := range [4]string{e.msg, e.path, e.ver, e.usr} {
		if v == "" {
			continue
		}
		if ids[i], err = s.intern(tx, v); err != nil {
			return err
		}
	}
	var shot, country any
	if e.img != nil {
		var id int64
		if err := tx.QueryRow(`INSERT INTO shot (ts, mime, img) VALUES (?,?,?) RETURNING id`, e.ts, e.mime, e.img).Scan(&id); err != nil {
			return err
		}
		shot = id
	}
	if e.country != "" {
		country = e.country
	}
	if _, err := tx.Exec(`INSERT INTO err (ts, site, kind, grp, msg, path, ver, usr, visitor, country, device, browser, os, shot, data)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		e.ts, siteID, e.kind, e.grp, ids[0], ids[1], ids[2], ids[3], e.visitor, country, e.device, e.browser, e.os, shot, e.data); err != nil {
		return err
	}
	return tx.Commit()
}

// purgeErrors deletes errors and screenshots older than `before`, then the oldest screenshots
// beyond maxShotTotal bytes, so a burst of reports can't fill the disk.
func (s *store) purgeErrors(before time.Time, maxShotTotal int64) (int64, error) {
	r, err := s.db.Exec(`DELETE FROM err WHERE ts < ?`, before.Unix())
	if err != nil {
		return 0, err
	}
	n, _ := r.RowsAffected()
	if _, err := s.db.Exec(`DELETE FROM shot WHERE ts < ? OR id NOT IN (SELECT shot FROM err WHERE shot IS NOT NULL)`, before.Unix()); err != nil {
		return n, err
	}
	if maxShotTotal > 0 {
		_, err = s.db.Exec(`DELETE FROM shot WHERE id IN (
			SELECT id FROM (SELECT id, sum(length(img)) OVER (ORDER BY id DESC) AS total FROM shot) WHERE total > ?)`, maxShotTotal)
		if err == nil {
			_, err = s.db.Exec(`UPDATE err SET shot = NULL WHERE shot IS NOT NULL AND shot NOT IN (SELECT id FROM shot)`)
		}
	}
	return n, err
}

// limiter is a fixed-window counter per (ip, kind): 60 exceptions / minute, 5 reports / 10 minutes.
type limiter struct {
	mu  sync.Mutex
	now func() time.Time
	m   map[string]*window
}

type window struct {
	start time.Time
	n     int
}

func newLimiter() *limiter { return &limiter{now: time.Now, m: map[string]*window{}} }

func (l *limiter) allow(ip string, kind int) bool {
	max, span := 60, time.Minute
	if kind == kindReport {
		max, span = 5, 10*time.Minute
	}
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.m) > 20000 {
		for k, w := range l.m {
			if now.Sub(w.start) > 10*time.Minute {
				delete(l.m, k)
			}
		}
	}
	k := ip + "\x00" + string(rune('0'+kind))
	w := l.m[k]
	if w == nil || now.Sub(w.start) > span {
		w = &window{start: now}
		l.m[k] = w
	}
	w.n++
	return w.n <= max
}
