import {randomUUID} from 'expo-crypto';
import {router} from 'expo-router';
import {Crosshair, Link2, Maximize2, Minimize2, Plus, Search, Trash2} from 'lucide-react-native';
import {useMemo, useState} from 'react';
import {Text, View} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Animated, {useAnimatedStyle, useSharedValue, type SharedValue} from 'react-native-reanimated';
import Svg, {Line} from 'react-native-svg';
import {scheduleOnRN} from 'react-native-worklets';
import type {KnowledgeGraph, KnowledgeNode, Relationship} from '../../frontend/src/knowledge';
import type {MapNode, MindMap} from '../../frontend/src/model';
import type {NoteSummary} from './database';
import {EntryRow, Header, noteRoute} from './explorer';
import {GlassBottomSheet, GlassButton, GlassSearchBar} from './glass';
import type {Live} from './model';
import {useTheme} from './theme';
import {Button, Copy, ErrorMessage, Field, Screen} from './ui';
import {useWorkspace} from './workspace';

const nodeWidth = 118;
const nodeHeight = 44;
type GraphRecord = Live<'mindmaps' | 'knowledgegraphs'>;
type Node = {id: string; title: string; x: number; y: number; noteIds: string[]};
type Edge = {id: string; source: string; target: string; label?: string; type?: Relationship['type']};
const links: Relationship['type'][] = ['related', 'depends', 'contains', 'explains', 'references', 'contradicts', 'extends', 'requires'];

function NodeCard({node, scale, inspect, move}: {
  node: Node; scale: SharedValue<number>; inspect: (id: string) => void;
  move: (id: string, x: number, y: number) => void;
}) {
  const t = useTheme();
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const animated = useAnimatedStyle(() => ({transform: [{translateX: dx.get()}, {translateY: dy.get()}]}));
  const drag = Gesture.Pan().maxPointers(1).minDistance(5).onUpdate(event => {
    dx.set(event.translationX / scale.get()); dy.set(event.translationY / scale.get());
  }).onEnd(() => {
    scheduleOnRN(move, node.id, node.x + dx.get(), node.y + dy.get());
  }).onFinalize(() => {dx.set(0); dy.set(0);});
  const tap = Gesture.Tap().onEnd((_event, recognized) => {if (recognized) scheduleOnRN(inspect, node.id);});
  return <GestureDetector gesture={Gesture.Race(drag, tap)}>
    <Animated.View accessible accessibilityRole="button" accessibilityLabel={node.title} accessibilityActions={[{name: 'activate'}]}
      onAccessibilityAction={() => inspect(node.id)} style={[{position: 'absolute', left: node.x, top: node.y, width: nodeWidth,
        minHeight: nodeHeight, borderRadius: 10, borderWidth: 1, borderColor: t.accent, backgroundColor: t.surface,
        paddingHorizontal: 7, justifyContent: 'center'}, animated]}>
      <Text numberOfLines={2} style={{color: t.text, fontSize: 12, fontWeight: '600'}}>{node.title}</Text>
    </Animated.View>
  </GestureDetector>;
}

export default function GraphCanvas({record}: {record: GraphRecord}) {
  const space = useWorkspace();
  const t = useTheme();
  const [selected, setSelected] = useState('');
  const [sheet, setSheet] = useState<'node' | 'search' | 'new' | 'link' | 'edge'>();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<NoteSummary[]>([]);
  const [edgeType, setEdgeType] = useState<Relationship['type']>('related');
  const [edgeId, setEdgeId] = useState('');
  const [error, setError] = useState('');
  const [full, setFull] = useState(false);
  const [size, setSize] = useState({width: 0, height: 0});
  const map = record.kind === 'mindmaps' ? record.data as MindMap : null;
  const graph = record.kind === 'knowledgegraphs' ? record.data as KnowledgeGraph : null;
  const nodes: Node[] = useMemo(() => map ? map.nodes.map(node => ({id: node.id, title: node.label, x: node.x, y: node.y,
    noteIds: node.noteId ? [node.noteId] : []})) : graph?.nodes ?? [], [map, graph]);
  const edges: Edge[] = map?.edges ?? graph?.relationships ?? [];
  const nodesById = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const current = nodesById.get(selected);
  const x = useSharedValue(0); const y = useSharedValue(0); const zoom = useSharedValue(1);
  const x0 = useSharedValue(0); const y0 = useSharedValue(0); const z0 = useSharedValue(1);
  const pan = Gesture.Pan().minDistance(7).maxPointers(1).onStart(() => {
    x0.set(x.get()); y0.set(y.get());
  }).onUpdate(event => {x.set(x0.get() + event.translationX); y.set(y0.get() + event.translationY);});
  const pinch = Gesture.Pinch().onStart(() => {z0.set(zoom.get());}).onUpdate(event => {
    zoom.set(Math.max(.24, Math.min(3, z0.get() * event.scale)));
  });
  const translate = useAnimatedStyle(() => ({transform: [{translateX: x.get()}, {translateY: y.get()}, {scale: zoom.get()}]}));

  async function update(transform: (data: MindMap | KnowledgeGraph) => MindMap | KnowledgeGraph) {
    try {
      const value = await space.db.get(record.kind, record.id);
      if (!value) throw new Error('This graph is no longer available.');
      await space.save({kind: record.kind, recordId: record.id, base: value.revision, data: transform(value.data)});
      setError('');
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not save this graph.');}
  }
  function patchNode(id: string, change: (node: MapNode | KnowledgeNode) => MapNode | KnowledgeNode) {
    return update(data => ({...data, nodes: data.nodes.map(node => node.id === id ? change(node) : node)} as MindMap | KnowledgeGraph));
  }
  function inspect(id: string) {
    setSelected(id);
    setDraft(nodesById.get(id)?.title ?? ''); setSheet('node');
  }
  function center(node?: Node) {
    zoom.set(1);
    x.set(node ? size.width / 2 - node.x - nodeWidth / 2 : 0);
    y.set(node ? size.height / 2 - node.y - nodeHeight / 2 : 0);
  }
  function moveNode(id: string, nextX: number, nextY: number) {
    void patchNode(id, node => ({...node, x: Math.round(nextX), y: Math.round(nextY)}));
  }
  function create() {
    const id = randomUUID();
    const title = draft.trim();
    const scale = zoom.get();
    const nx = Math.round(size.width / 2 - x.get() / scale - nodeWidth / 2);
    const ny = Math.round(size.height / 2 - y.get() / scale - nodeHeight / 2);
    void update(data => {
      if ('edges' in data) return {...data, nodes: [...data.nodes, {id, label: title, x: nx, y: ny, color: 'blue', noteId: ''}]};
      return {...data, nodes: [...data.nodes, {id, title, description: '', markdown: '', instructions: '',
        noteIds: [], tagIds: [], group: '', metadata: {}, type: 'concept', x: nx, y: ny}]};
    });
    setSheet(undefined);
  }
  function setRelationship(target: string) {
    if (!current) return;
    void update(data => {
      if ('edges' in data) {
        if (data.edges.some(edge => edge.source === current.id && edge.target === target && edge.id !== edgeId)) return data;
        const edge = {id: edgeId || randomUUID(), source: current.id, target};
        return {...data, edges: [...data.edges.filter(item => item.id !== edge.id), edge]};
      }
      const previous = data.relationships.find(item => item.id === edgeId);
      const edge = {id: edgeId || randomUUID(), source: current.id, target, type: edgeType,
        label: previous?.label ?? '', bidirectional: previous?.bidirectional ?? false};
      return {...data, relationships: [...data.relationships.filter(item => item.id !== edge.id), edge]};
    });
    setSheet('node');
  }

  return <Screen>
    <Header title={full ? 'Graph' : record.data.title} back actions={<>
      <GlassButton label="Search nodes" icon={Search} onPress={() => {setQuery(''); setSheet('search');}}/>
      <GlassButton label="Center canvas" icon={Crosshair} onPress={() => center(nodes[0])}/>
      <GlassButton label={full ? 'Show graph title' : 'Fullscreen'} icon={full ? Minimize2 : Maximize2} onPress={() => setFull(!full)}/>
      <GlassButton label="Add node" icon={Plus} onPress={() => {setDraft(''); setSheet('new');}}/>
    </>}/>
    {!!error && <ErrorMessage>{error}</ErrorMessage>}
    <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
      <View onLayout={event => {
        const next = event.nativeEvent.layout;
        if (!size.width && nodes[0]) {
          x.set(next.width / 2 - nodes[0].x - nodeWidth / 2);
          y.set(next.height / 2 - nodes[0].y - nodeHeight / 2);
        }
        setSize({width: next.width, height: next.height});
      }} style={{flex: 1, overflow: 'hidden', backgroundColor: t.background}} accessibilityLabel="Graph canvas">
        <Animated.View style={[{width: size.width, height: size.height}, translate]}>
          <Svg pointerEvents="none" width={size.width} height={size.height} style={{position: 'absolute', overflow: 'visible'}}>
            {edges.map(edge => {
              const a = nodesById.get(edge.source); const b = nodesById.get(edge.target);
              return a && b ? <Line key={edge.id} x1={a.x + nodeWidth / 2} y1={a.y + nodeHeight / 2}
                x2={b.x + nodeWidth / 2} y2={b.y + nodeHeight / 2} stroke={t.dim} strokeWidth={1.7}/> : null;
            })}
          </Svg>
          {nodes.map(node => <NodeCard key={node.id} node={node} scale={zoom} inspect={inspect} move={moveNode}/>)}
        </Animated.View>
        {!nodes.length && <View pointerEvents="none" style={{position: 'absolute', top: 24, left: 16}}><Copy>Add a node to get started.</Copy></View>}
      </View>
    </GestureDetector>
    {sheet && <GlassBottomSheet title={{node: 'Node details', search: 'Find a node', new: 'New node', link: 'Link a note', edge: 'Edit relationship'}[sheet]} close={() => setSheet(undefined)}>
      {sheet === 'search' && <>
        <GlassSearchBar value={query} onChange={setQuery} placeholder="Search nodes"/>
        {nodes.filter(node => node.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).slice(0, 75).map(node =>
          <GlassButton key={node.id} label={node.title} onPress={() => {center(node); inspect(node.id);}}/>)}
      </>}
      {(sheet === 'new' || sheet === 'node') && <Field label="Node title" value={draft} maxLength={100} onChangeText={setDraft}/>}
      {sheet === 'new' && <Button label="Add node" disabled={!draft.trim()} onPress={create}/>}
      {sheet === 'node' && current && <>
        <Button label="Save title" disabled={!draft.trim() || draft.trim() === current.title} onPress={() =>
          void patchNode(current.id, node => 'label' in node ? {...node, label: draft.trim()} : {...node, title: draft.trim()})}/>
        {current.noteIds.map((id, index) => <EntryRow key={id} icon={Link2} title={'Open linked note ' + (index + 1)} onPress={() => router.push(noteRoute(id))}/>)}
        <Button label="Link an existing note" secondary onPress={() => {setQuery(''); setMatches([]); setSheet('link');}}/>
        {edges.filter(edge => edge.source === current.id).map(edge => <EntryRow key={edge.id} icon={Link2}
          title={nodesById.get(edge.target)?.title ?? 'Relationship'} detail={edge.type ?? 'Link'} onPress={() => {
            setEdgeId(edge.id); setEdgeType(edge.type ?? 'related'); setSheet('edge');
          }}/>)}
        <Button label="Add relationship" secondary onPress={() => {setEdgeId(''); setEdgeType('related'); setSheet('edge');}}/>
        <GlassButton label="Delete node" danger icon={Trash2} showLabel onPress={() => {
          void update(data => 'edges' in data ? {...data, nodes: data.nodes.filter(node => node.id !== current.id),
            edges: data.edges.filter(edge => edge.source !== current.id && edge.target !== current.id)} :
            {...data, nodes: data.nodes.filter(node => node.id !== current.id),
              relationships: data.relationships.filter(edge => edge.source !== current.id && edge.target !== current.id)});
          setSheet(undefined);
        }}/>
      </>}
      {sheet === 'link' && current && <>
        <GlassSearchBar value={query} onChange={value => {
          setQuery(value);
          void space.db.notes({query: value.trim(), limit: 20}).then(setMatches).catch(() => {});
        }}/>
        {matches.map(note => <GlassButton key={note.id} label={note.title} onPress={() => {
          void patchNode(current.id, node => 'label' in node ? {...node, noteId: note.id} :
            {...node, noteIds: [...new Set([...node.noteIds, note.id])]});
          setSheet('node');
        }}/>)}
      </>}
      {sheet === 'edge' && current && <>
        {graph && <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>{links.map(type =>
          <GlassButton key={type} label={type} selected={edgeType === type} onPress={() => setEdgeType(type)}/>)}</View>}
        <Copy>Target node</Copy>
        {nodes.filter(node => node.id !== current.id).map(node => <GlassButton key={node.id} label={node.title} onPress={() => setRelationship(node.id)}/>)}
        {!!edgeId && <GlassButton label="Remove relationship" icon={Trash2} danger showLabel onPress={() => {
          void update(data => 'edges' in data ? {...data, edges: data.edges.filter(edge => edge.id !== edgeId)} :
            {...data, relationships: data.relationships.filter(edge => edge.id !== edgeId)});
          setSheet('node');
        }}/>}
      </>}
    </GlassBottomSheet>}
  </Screen>;
}
