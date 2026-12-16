package localai

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var ErrDestination = errors.New("provider destination is not approved")

type resolver interface {
	LookupNetIP(context.Context, string, string) ([]netip.Addr, error)
}

type destination struct {
	origin *url.URL
	ips    map[netip.Addr]bool
}

type Policy struct {
	approved map[string]destination
	resolver resolver
}

func origin(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery ||
		u.Fragment != "" || u.RawPath != "" || (u.Path != "" && u.Path != "/") ||
		(u.Scheme != "https" && u.Scheme != "http") || strings.Contains(u.Hostname(), "%") {
		return nil, ErrDestination
	}
	host := strings.ToLower(u.Hostname())
	if ip, err := netip.ParseAddr(host); err == nil {
		host = ip.Unmap().String()
	} else if len(host) > 253 || strings.Trim(host, "abcdefghijklmnopqrstuvwxyz0123456789.-") != "" ||
		strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") {
		return nil, ErrDestination
	}
	port := u.Port()
	if port == "" {
		port = "443"
		if u.Scheme == "http" {
			port = "80"
		}
	}
	number, err := strconv.ParseUint(port, 10, 16)
	if err != nil || number == 0 {
		return nil, ErrDestination
	}
	return &url.URL{Scheme: u.Scheme, Host: net.JoinHostPort(host, strconv.FormatUint(number, 10))}, nil
}

var blockedAddresses = map[netip.Addr]bool{
	netip.MustParseAddr("100.100.100.200"): true,
	netip.MustParseAddr("168.63.129.16"):   true,
	netip.MustParseAddr("fd00:ec2::254"):   true,
}

func allowedAddress(ip netip.Addr, scheme string) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || ip.Zone() != "" || ip.IsLinkLocalUnicast() || blockedAddresses[ip] ||
		!(ip.IsGlobalUnicast() || ip.IsLoopback()) {
		return false
	}
	return scheme == "https" || ip.IsPrivate() || ip.IsLoopback()
}

// NewPolicy approves exact origins. A named host also requires an explicit
// list of IP addresses, which is checked again at each connection.
func NewPolicy(entries string) (*Policy, error) {
	policy := &Policy{approved: make(map[string]destination), resolver: net.DefaultResolver}
	for _, entry := range strings.Split(entries, ",") {
		if strings.TrimSpace(entry) == "" {
			continue
		}
		raw, pins, named := strings.Cut(entry, "=")
		target, err := origin(raw)
		if err != nil {
			return nil, ErrDestination
		}
		addresses := make(map[netip.Addr]bool)
		if ip, err := netip.ParseAddr(target.Hostname()); err == nil {
			if named || !allowedAddress(ip, target.Scheme) {
				return nil, ErrDestination
			}
			addresses[ip] = true
		} else {
			if !named {
				return nil, ErrDestination
			}
			for _, pin := range strings.Split(pins, "|") {
				ip, err := netip.ParseAddr(strings.TrimSpace(pin))
				if err != nil || !allowedAddress(ip, target.Scheme) {
					return nil, ErrDestination
				}
				addresses[ip.Unmap()] = true
			}
		}
		if len(policy.approved) >= 24 || len(addresses) > 8 {
			return nil, ErrDestination
		}
		if _, exists := policy.approved[target.String()]; exists {
			return nil, ErrDestination
		}
		policy.approved[target.String()] = destination{origin: target, ips: addresses}
	}
	return policy, nil
}

func (p *Policy) approvedOrigin(raw string) (destination, error) {
	u, err := origin(raw)
	if err != nil {
		return destination{}, err
	}
	target, ok := p.approved[u.String()]
	if !ok {
		return destination{}, ErrDestination
	}
	return target, nil
}

func (p *Policy) resolved(ctx context.Context, target destination) ([]netip.Addr, error) {
	if literal, err := netip.ParseAddr(target.origin.Hostname()); err == nil {
		return []netip.Addr{literal}, nil
	}
	addresses, err := p.resolver.LookupNetIP(ctx, "ip", target.origin.Hostname())
	if err != nil {
		return nil, ErrUnavailable
	}
	if len(addresses) == 0 || len(addresses) > 16 {
		return nil, ErrDestination
	}
	for _, address := range addresses {
		if !target.ips[address.Unmap()] || !allowedAddress(address, target.origin.Scheme) {
			return nil, ErrDestination
		}
	}
	return addresses, nil
}

func (p *Policy) client(target destination) *http.Client {
	dialer := &net.Dialer{Timeout: 4 * time.Second}
	transport := &http.Transport{
		DisableKeepAlives:      true,
		DisableCompression:     true,
		ForceAttemptHTTP2:      true,
		TLSHandshakeTimeout:    5 * time.Second,
		MaxResponseHeaderBytes: 32 << 10,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			if address != target.origin.Host {
				return nil, ErrDestination
			}
			addresses, err := p.resolved(ctx, target)
			if err != nil {
				return nil, err
			}
			for _, ip := range addresses {
				connection, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), target.origin.Port()))
				if err == nil {
					return connection, nil
				}
			}
			return nil, ErrUnavailable
		},
	}
	return &http.Client{
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return ErrDestination
		},
	}
}
