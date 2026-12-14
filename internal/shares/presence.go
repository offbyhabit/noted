package shares

import "sync"

type Presence struct {
	mu     sync.Mutex
	active int
	rooms  map[string]*room
}

type room struct {
	streams map[chan struct{}]struct{}
	visits  map[string]int
}

func (p *Presence) Join(token, visit string) (<-chan struct{}, func(), bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.rooms[token]
	if p.active >= 256 || (r != nil && len(r.streams) >= 64) {
		return nil, nil, false
	}
	if r == nil {
		if p.rooms == nil {
			p.rooms = make(map[string]*room)
		}
		r = &room{streams: make(map[chan struct{}]struct{}), visits: make(map[string]int)}
		p.rooms[token] = r
	}
	changes := make(chan struct{}, 1)
	r.streams[changes] = struct{}{}
	r.visits[visit]++
	p.active++
	r.notify()
	return changes, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if _, exists := r.streams[changes]; !exists {
			return
		}
		delete(r.streams, changes)
		p.active--
		r.visits[visit]--
		if r.visits[visit] == 0 {
			delete(r.visits, visit)
		}
		if len(r.streams) == 0 {
			delete(p.rooms, token)
		} else {
			r.notify()
		}
	}, true
}

func (p *Presence) Count(token string) int {
	p.mu.Lock()
	defer p.mu.Unlock()
	if r := p.rooms[token]; r != nil {
		return len(r.visits)
	}
	return 0
}

func (p *Presence) Notify(token string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if r := p.rooms[token]; r != nil {
		r.notify()
	}
}

func (r *room) notify() {
	for stream := range r.streams {
		select {
		case stream <- struct{}{}:
		default:
		}
	}
}
