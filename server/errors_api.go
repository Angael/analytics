package main

import (
	"database/sql"
	"net/http"
	"strconv"
	"time"
)

// errGroup is one fingerprint of app exceptions within the range.
type errGroup struct {
	Grp     string `json:"grp"` // int64 as string: doesn't fit a JS number
	Msg     string `json:"msg"`
	Path    string `json:"path"`
	Ver     string `json:"ver"`
	Count   int64  `json:"count"`
	Users   int64  `json:"users"`
	First   int64  `json:"first"`
	Last    int64  `json:"last"`
	LastID  int64  `json:"lastId"`
	Ignored bool   `json:"ignored"`
}

// errItem is one stored error or report. Detail fields are only filled by the single-item endpoint.
type errItem struct {
	ID      int64             `json:"id"`
	TS      int64             `json:"ts"`
	Kind    string            `json:"kind"` // "exception" | "report"
	Grp     string            `json:"grp,omitempty"`
	Msg     string            `json:"msg,omitempty"`
	Path    string            `json:"path"`
	Ver     string            `json:"ver,omitempty"`
	User    string            `json:"user,omitempty"`
	Country string            `json:"country,omitempty"`
	Device  string            `json:"device"`
	Browser string            `json:"browser"`
	OS      string            `json:"os"`
	Shot    int64             `json:"shot,omitempty"`
	Seen    bool              `json:"seen"`
	Comment string            `json:"comment,omitempty"`
	Data    map[string]string `json:"data,omitempty"`
}

type errList struct {
	Groups  []errGroup `json:"groups"`
	Reports []errItem  `json:"reports"`
}

func (s *store) siteID(name string) (int64, bool) {
	var id int64
	err := s.db.QueryRow(`SELECT id FROM str WHERE s = ?`, name).Scan(&id)
	return id, err == nil
}

// errorsHandler: GET /api/errors?site=blog&from=<unix>&to=<unix>
// Exception groups (most recent first) and feedback reports (newest first) in the range.
func (s *store) errorsHandler(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	now := time.Now().Unix()
	to := int64(atoiDef(q.Get("to"), int(now)))
	from := int64(atoiDef(q.Get("from"), int(to-30*86400)))
	out := errList{Groups: []errGroup{}, Reports: []errItem{}}
	site, ok := s.siteID(q.Get("site"))
	if !ok {
		writeJSON(w, out)
		return
	}
	rows, err := s.db.Query(`
		SELECT g.grp, m.s, p.s, v.s, g.n, g.u, g.first, g.last, g.lastId, i.grp IS NOT NULL
		FROM (SELECT grp, count(*) n, count(DISTINCT visitor) u, min(ts) first, max(ts) last, max(id) lastId
		      FROM err WHERE site = ? AND kind = 0 AND ts >= ? AND ts < ? GROUP BY grp) g
		JOIN err e ON e.id = g.lastId
		LEFT JOIN str m ON m.id = e.msg LEFT JOIN str p ON p.id = e.path LEFT JOIN str v ON v.id = e.ver
		LEFT JOIN err_ignore i ON i.site = ? AND i.grp = g.grp
		ORDER BY g.last DESC LIMIT 500`, site, from, to, site)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	for rows.Next() {
		var g errGroup
		var grp int64
		var m, p, v sql.NullString
		if err := rows.Scan(&grp, &m, &p, &v, &g.Count, &g.Users, &g.First, &g.Last, &g.LastID, &g.Ignored); err != nil {
			rows.Close()
			http.Error(w, err.Error(), 500)
			return
		}
		g.Grp, g.Msg, g.Path, g.Ver = strconv.FormatInt(grp, 10), m.String, p.String, v.String
		out.Groups = append(out.Groups, g)
	}
	rows.Close()

	out.Reports, err = s.queryErrItems(`e.site = ? AND e.kind = 1 AND e.ts >= ? AND e.ts < ?`, 300, true, site, from, to)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	writeJSON(w, out)
}

// errorEventsHandler: GET /api/errors/events?site=blog&grp=<fingerprint> (latest 50 occurrences, with details)
// or GET /api/errors/events?id=<id> (one item).
func (s *store) errorEventsHandler(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var items []errItem
	var err error
	if id := q.Get("id"); id != "" {
		items, err = s.queryErrItems(`e.id = ?`, 1, true, atoiDef(id, -1))
	} else {
		site, ok := s.siteID(q.Get("site"))
		grp, perr := strconv.ParseInt(q.Get("grp"), 10, 64)
		if !ok || perr != nil {
			writeJSON(w, []errItem{})
			return
		}
		items, err = s.queryErrItems(`e.site = ? AND e.grp = ?`, 50, true, site, grp)
	}
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	writeJSON(w, items)
}

func (s *store) queryErrItems(where string, limit int, detail bool, args ...any) ([]errItem, error) {
	rows, err := s.db.Query(`
		SELECT e.id, e.ts, e.kind, e.grp, m.s, p.s, v.s, u.s, e.country, e.device, e.browser, e.os, e.shot, e.seen, e.data
		FROM err e
		LEFT JOIN str m ON m.id = e.msg LEFT JOIN str p ON p.id = e.path
		LEFT JOIN str v ON v.id = e.ver LEFT JOIN str u ON u.id = e.usr
		WHERE `+where+` ORDER BY e.id DESC LIMIT `+strconv.Itoa(limit), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []errItem{}
	for rows.Next() {
		var x errItem
		var kind, device, browser, os int
		var grp int64
		var m, p, v, u, country sql.NullString
		var shot sql.NullInt64
		var data []byte
		if err := rows.Scan(&x.ID, &x.TS, &kind, &grp, &m, &p, &v, &u, &country, &device, &browser, &os, &shot, &x.Seen, &data); err != nil {
			return nil, err
		}
		x.Kind = "exception"
		if kind == kindReport {
			x.Kind = "report"
		}
		if grp != 0 {
			x.Grp = strconv.FormatInt(grp, 10)
		}
		x.Msg, x.Path, x.Ver, x.User, x.Country = m.String, p.String, v.String, u.String, country.String
		x.Device, x.Browser, x.OS = label(devices, device), label(browsers, browser), label(oses, os)
		x.Shot = shot.Int64
		if detail && data != nil {
			d := ungz(data)
			x.Comment = d.Get("c")
			x.Data = map[string]string{}
			for k := range d {
				if k != "c" {
					x.Data[k] = d.Get(k)
				}
			}
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func label(l []string, i int) string {
	if i >= 0 && i < len(l) {
		return l[i]
	}
	return l[0]
}

// shotHandler: GET /api/shot?id=<id>. Served with a locked-down CSP and nosniff, since the bytes come from the public.
func (s *store) shotHandler(w http.ResponseWriter, r *http.Request) {
	var mime string
	var img []byte
	if err := s.db.QueryRow(`SELECT mime, img FROM shot WHERE id = ?`, atoiDef(r.URL.Query().Get("id"), -1)).Scan(&mime, &img); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Write(img)
}

// errorActionHandler: POST /api/errors/action with form fields
//
//	op=ignore|unignore site=… grp=…   mute a fingerprint (new occurrences are dropped at ingest)
//	op=seen|unseen id=…                mark a report as read
//	op=delete id=…                     delete one item and its screenshot
//
// Requires the X-Requested-With header: browsers can't send it cross-site without a CORS preflight,
// which this server never allows, so a page elsewhere can't ride on the cached basic-auth login.
func (s *store) errorActionHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.Header.Get("X-Requested-With") == "" {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	f := r.PostForm
	id := atoiDef(f.Get("id"), -1)
	var err error
	switch f.Get("op") {
	case "ignore", "unignore":
		site, ok := s.siteID(f.Get("site"))
		grp, perr := strconv.ParseInt(f.Get("grp"), 10, 64)
		if !ok || perr != nil {
			http.Error(w, "bad request", 400)
			return
		}
		if f.Get("op") == "ignore" {
			_, err = s.db.Exec(`INSERT OR IGNORE INTO err_ignore VALUES (?, ?)`, site, grp)
		} else {
			_, err = s.db.Exec(`DELETE FROM err_ignore WHERE site = ? AND grp = ?`, site, grp)
		}
	case "seen":
		_, err = s.db.Exec(`UPDATE err SET seen = 1 WHERE id = ?`, id)
	case "unseen":
		_, err = s.db.Exec(`UPDATE err SET seen = 0 WHERE id = ?`, id)
	case "delete":
		if _, err = s.db.Exec(`DELETE FROM shot WHERE id = (SELECT shot FROM err WHERE id = ?)`, id); err == nil {
			_, err = s.db.Exec(`DELETE FROM err WHERE id = ?`, id)
		}
	default:
		http.Error(w, "bad op", 400)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
