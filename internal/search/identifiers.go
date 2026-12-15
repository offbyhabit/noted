package search

type Kind string

const (
	NoteKind  Kind = "note"
	GraphKind Kind = "graph"
	NodeKind  Kind = "node"
	ChunkKind Kind = "chunk"
)

type Reference struct {
	Kind Kind
	ID   string
}

type lookupKey struct {
	kind  Kind
	value string
}

// Identifiers is a scoped hash index. Its caller serializes mutations and reads.
type Identifiers struct {
	byID    map[Reference][]lookupKey
	aliases map[lookupKey]map[string]struct{}
}

func NewIdentifiers() *Identifiers {
	return &Identifiers{byID: make(map[Reference][]lookupKey), aliases: make(map[lookupKey]map[string]struct{})}
}

func (i *Identifiers) Put(ref Reference, names ...string) {
	i.Delete(ref)
	i.byID[ref] = nil
	for _, name := range names {
		value := identifier(name)
		if value == "" {
			continue
		}
		key := lookupKey{kind: ref.Kind, value: value}
		group := i.aliases[key]
		if group == nil {
			group = make(map[string]struct{})
			i.aliases[key] = group
		}
		group[ref.ID] = struct{}{}
		i.byID[ref] = append(i.byID[ref], key)
	}
}

func (i *Identifiers) Delete(ref Reference) {
	for _, key := range i.byID[ref] {
		group := i.aliases[key]
		delete(group, ref.ID)
		if len(group) == 0 {
			delete(i.aliases, key)
		}
	}
	delete(i.byID, ref)
}

func (i *Identifiers) Has(ref Reference) bool {
	_, ok := i.byID[ref]
	return ok
}

func (i *Identifiers) names(kind Kind, normalized string) map[string]struct{} {
	return i.aliases[lookupKey{kind: kind, value: normalized}]
}

func (i *Identifiers) Match(kind Kind, name string) []Reference {
	group := i.names(kind, identifier(name))
	matches := make([]Reference, 0, len(group))
	for id := range group {
		matches = append(matches, Reference{Kind: kind, ID: id})
	}
	return matches
}
