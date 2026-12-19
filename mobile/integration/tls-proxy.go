package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
)

func main() {
	if len(os.Args) != 5 {
		log.Fatal("expected backend port, TLS port, certificate, and key")
	}
	upstream := &url.URL{Scheme: "http", Host: "127.0.0.1:" + os.Args[1]}
	server := &http.Server{
		Addr:    "127.0.0.1:" + os.Args[2],
		Handler: httputil.NewSingleHostReverseProxy(upstream),
	}
	log.Fatal(server.ListenAndServeTLS(os.Args[3], os.Args[4]))
}
