package middleware

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

func JSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
func Error(w http.ResponseWriter, status int, message string) {
	JSON(w, status, map[string]string{"error": message})
}
func Decode(w http.ResponseWriter, r *http.Request, payload any) bool {
	return DecodeWithin(w, r, payload, 2<<20, "Request exceeds 2 MiB.")
}

func DecodeWithin(w http.ResponseWriter, r *http.Request, payload any, limit int64, limitMessage string) bool {
	if r.ContentLength > limit {
		Error(w, 413, limitMessage)
		return false
	}
	if strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) != "application/json" {
		Error(w, 415, "Expected application/json.")
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(payload)
	if err == nil {
		if trailing := decoder.Decode(new(any)); trailing == io.EOF {
			return true
		} else {
			err = trailing
		}
	}
	var oversized *http.MaxBytesError
	if errors.As(err, &oversized) {
		Error(w, 413, limitMessage)
		return false
	}
	Error(w, 400, "Invalid JSON request.")
	return false
}
func Headers(secure bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; media-src 'self' blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if secure {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}
func API(origin string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Method != "GET" && r.Method != "HEAD" && (r.Header.Get("X-Noted-Request") != "1" || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin) || r.Header.Get("Sec-Fetch-Site") == "cross-site") {
			Error(w, 403, "Request origin could not be verified.")
			return
		}
		next.ServeHTTP(w, r)
	})
}
func Recover(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recover() != nil {
				log.Error("request panic", "method", r.Method)
				Error(w, 500, "Internal server error.")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

type window struct {
	count   int
	expires time.Time
}
type Limiter struct {
	Trusted []*net.IPNet
	PerIP   int
	Global  int
	mu      sync.Mutex
	entries map[string]window
	global  window
}

func (l *Limiter) ip(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	trusted := func(addr string) bool {
		ip := net.ParseIP(addr)
		for _, network := range l.Trusted {
			if network.Contains(ip) {
				return true
			}
		}
		return false
	}
	if !trusted(host) {
		return host
	}
	chain := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(chain) - 1; i >= 0; i-- {
		ip := net.ParseIP(strings.TrimSpace(chain[i]))
		if ip == nil {
			break
		}
		host = ip.String()
		if !trusted(host) {
			break
		}
	}
	return host
}
func (l *Limiter) Allow(r *http.Request) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.entries == nil {
		l.entries = map[string]window{}
	}
	if !now.Before(l.global.expires) {
		l.global = window{expires: now.Add(time.Minute)}
	}
	global, perIP := l.Global, l.PerIP
	if global == 0 {
		global = 80
	}
	if perIP == 0 {
		perIP = 12
	}
	if l.global.count >= global {
		return false
	}
	for key, entry := range l.entries {
		if !now.Before(entry.expires) {
			delete(l.entries, key)
		}
	}
	key := l.ip(r)
	entry := l.entries[key]
	if entry.count >= perIP {
		return false
	}
	if entry.count == 0 {
		entry.expires = now.Add(time.Minute)
	}
	entry.count++
	l.entries[key] = entry
	l.global.count++
	return true
}
