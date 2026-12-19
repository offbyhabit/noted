import {router, useLocalSearchParams, usePreventRemove} from 'expo-router';
import {Bold, Code2, History, IndentIncrease, Italic, Link2, List, ListChecks, Pencil, Redo2, Share2, Table2, Undo2} from 'lucide-react-native';
import {type ComponentRef, useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Alert, AppState, Keyboard, KeyboardAvoidingView, Platform, TextInput, View, useWindowDimensions} from 'react-native';
import type {WorkspaceDB} from '../../../src/database';
import {Header, noteRoute} from '../../../src/explorer';
import {GlassBottomSheet, GlassButton, GlassSegmentedControl, GlassToolbar} from '../../../src/glass';
import {Markdown} from '../../../src/markdown';
import {parseMarkdown, replaceSelection, tableMarkdown, type MarkdownNode, type Selection} from '../../../src/markdown-source';
import type {Live, Note} from '../../../src/model';
import {useTheme} from '../../../src/theme';
import {Button, Copy, ErrorMessage, Field, Screen} from '../../../src/ui';
import {useLocal, useWorkspace} from '../../../src/workspace';

const modes = [{label: 'Read', value: 'read'}, {label: 'Source', value: 'source'}, {label: 'Live preview', value: 'preview'}] as const;
type Mode = typeof modes[number]['value'];
type Draft = Pick<Note, 'title' | 'body'>;
type EditTable = {start: number; end: number; rows: string[][]};
const compare = (one: Draft, two: Draft) => one.title === two.title && one.body === two.body;

function Editor({record, initiallyEditing}: {record: Live<'notes'>; initiallyEditing: boolean}) {
  const id = record.id;
  const workspace = useWorkspace();
  const t = useTheme();
  const {width} = useWindowDimensions();
  const [mode, setMode] = useState<Mode>(initiallyEditing ? 'source' : 'read');
  const [draft, setDraft] = useState<Draft>(record.data);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const [historyAvailable, setHistoryAvailable] = useState({undo: false, redo: false});
  const [history, setHistory] = useState<Live<'notes'>[]>();
  const [language, setLanguage] = useState(false);
  const [link, setLink] = useState(false);
  const [linkURL, setLinkURL] = useState('');
  const [table, setTable] = useState<EditTable>();
  const [forcedSelection, setForcedSelection] = useState<Selection>();
  const current = useRef<Draft>(record.data);
  const last = useRef<Draft>(record.data);
  const base = useRef(record.revision);
  const lastRecord = useRef(record);
  useLayoutEffect(() => {lastRecord.current = record;}, [record]);
  const inFlight = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const selection = useRef<Selection>({start: 0, end: 0});
  const past = useRef<Draft[]>([]);
  const future = useRef<Draft[]>([]);
  const groupTime = useRef(0);
  const displayed = mode === 'read' && !unsaved ? record.data : draft;
  const preview = useDeferredValue(displayed.body);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const desired = current.current;
    const write = inFlight.current.catch(() => {}).then(async () => {
      if (compare(desired, last.current)) {if (compare(current.current, desired)) setUnsaved(false); return;}
      const visible = await workspace.db.get('notes', id);
      if (visible && compare(visible.data, last.current)) base.current = visible.revision;
      await workspace.save({kind: 'notes', recordId: id, base: base.current,
        data: {...(visible?.data ?? lastRecord.current.data), ...desired, title: desired.title.trim() || 'Untitled note'}}, 900);
      last.current = {...desired, title: desired.title.trim() || 'Untitled note'};
      if (compare(current.current, desired)) setUnsaved(false);
      setError('');
    });
    inFlight.current = write;
    void write.catch(() => setError('Could not save changes to this device. Try saving again.'));
    return write;
  }, [id, workspace]);

  usePreventRemove(unsaved, ({repeat}) => {
    void flush().then(repeat).catch(() => {});
  });
  useEffect(() => {
    const app = AppState.addEventListener('change', state => {if (state !== 'active') void flush().catch(() => {});});
    return () => {app.remove(); void flush().catch(() => {});};
  }, [flush]);

  function change(value: Draft, typing = false, recordHistory = true) {
    if (compare(value, current.current)) return;
    const now = Date.now();
    if (recordHistory) {
      if (!typing || now - groupTime.current > 420) {
        past.current = [...past.current.slice(-19), current.current];
      }
      future.current = [];
    }
    groupTime.current = typing ? now : 0;
    current.current = value;
    setUnsaved(true);
    setDraft(value);
    setHistoryAvailable({undo: !!past.current.length, redo: !!historyAvailable.redo});
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {void flush().catch(() => {});}, 280);
  }

  function insert(prefix: string, suffix = '', placeholder = '', range = selection.current) {
    const next = replaceSelection(current.current.body, range, prefix, suffix, placeholder);
    change({...current.current, body: next.body});
    selection.current = next.selection;
    setForcedSelection(next.selection);
    input.current?.focus();
  }

  function undo(redo = false) {
    const from = redo ? future : past;
    const to = redo ? past : future;
    const value = from.current.pop();
    if (!value) return;
    to.current = [...to.current, current.current];
    change(value, false, false);
  }

  async function readMode(next: Mode) {
    try {
      await flush();
      if (next === 'read') Keyboard.dismiss();
      if (mode === 'read' && next !== 'read') {
        const latest = await workspace.db.get('notes', id);
        if (latest) {
          current.current = last.current = latest.data;
          base.current = latest.revision;
          setDraft(latest.data);
        }
      }
      setMode(next);
    } catch {}
  }

  function editTable() {
    const body = current.current.body;
    const cursor = selection.current.start;
    const found = parseMarkdown(body).children?.find(node => node.type === 'table' &&
      (node.position?.start.offset ?? Infinity) <= cursor && (node.position?.end.offset ?? -1) >= cursor);
    if (found?.position) {
      const content = (cell: MarkdownNode) => body.slice(cell.position?.start.offset ?? 0, cell.position?.end.offset ?? 0).trim();
      setTable({start: found.position.start.offset ?? cursor, end: found.position.end.offset ?? cursor,
        rows: found.children?.map(row => row.children?.map(content) ?? []) ?? []});
    } else setTable({start: cursor, end: cursor, rows: [['Column 1', 'Column 2'], ['', '']]});
    Keyboard.dismiss();
  }

  async function openWiki(name: string) {
    const local = await workspace.db.notes({query: name, limit: 30});
    const row = local.find(item => item.title.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (row) router.push(noteRoute(row.id));
    else Alert.alert('Note unavailable', name);
  }

  async function revisions() {
    try {
      setHistory(await workspace.api.get<Live<'notes'>[]>('/notes/' + id + '/revisions'));
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not load revisions.');}
  }

  const toolbar = [
    {label: 'Undo', icon: Undo2, onPress: () => undo(), disabled: !historyAvailable.undo},
    {label: 'Redo', icon: Redo2, onPress: () => undo(true), disabled: !historyAvailable.redo},
    {label: 'Bold', icon: Bold, onPress: () => insert('**', '**', 'bold')},
    {label: 'Italic', icon: Italic, onPress: () => insert('*', '*', 'italic')},
    {label: 'List', icon: List, onPress: () => insert('\n- ', '', 'item')},
    {label: 'Task list', icon: ListChecks, onPress: () => insert('\n- [ ] ', '', 'task')},
    {label: 'Indent code', icon: IndentIncrease, onPress: () => insert('    ')},
    {label: 'Code language', icon: Code2, onPress: () => {Keyboard.dismiss(); setLanguage(true);}},
    {label: 'Link', icon: Link2, onPress: () => {Keyboard.dismiss(); setLinkURL(''); setLink(true);}},
    {label: 'Edit table', icon: Table2, onPress: editTable},
  ];
  const source = <TextInput ref={input} accessibilityLabel="Markdown source" multiline value={draft.body} autoCorrect={false}
    autoCapitalize="none" placeholder="Write in Markdown…" placeholderTextColor={t.dim}
    onChangeText={body => change({...current.current, body}, true)} selection={forcedSelection}
    onSelectionChange={event => {
      const next = event.nativeEvent.selection;
      selection.current = next;
      if (forcedSelection && next.start === forcedSelection.start && next.end === forcedSelection.end) setForcedSelection(undefined);
    }}
    style={{flex: 1, color: t.text, backgroundColor: t.surface, padding: 13, fontSize: t.appearance.fontSize,
      textAlignVertical: 'top', fontFamily: 'monospace', borderRadius: 9}}/>;
  return <Screen>
    <KeyboardAvoidingView style={{flex: 1}} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title={mode === 'read' ? displayed.title || 'Untitled note' : 'Edit note'} back actions={<>
        <GlassButton label="Revisions" icon={History} onPress={() => void revisions()} disabled={!record.revision}/>
        <GlassButton label="Share note" icon={Share2} onPress={() => router.push({pathname: '/share/[id]', params: {id}})} disabled={!record.revision}/>
        {mode === 'read' && <GlassButton label="Edit note" icon={Pencil} onPress={() => void readMode('source')}/>}
      </>}/>
      <View style={{paddingHorizontal: 12, marginBottom: 5}}>
        <GlassSegmentedControl options={modes} value={mode} onChange={next => void readMode(next)}/>
        {!!error && <><ErrorMessage>{error}</ErrorMessage><GlassButton label="Save again" onPress={() => void flush().catch(() => {})}/></>}
        {mode !== 'read' && <TextInput accessibilityLabel="Note title" value={draft.title} maxLength={160}
          onChangeText={title => change({...current.current, title})} placeholder="Untitled note" placeholderTextColor={t.dim}
          style={{color: t.text, fontWeight: '700', fontSize: 20, paddingHorizontal: 5, minHeight: 47}}/>}
      </View>
      <View style={{flex: 1, flexDirection: mode === 'preview' && width > 720 ? 'row' : 'column', paddingHorizontal: mode === 'read' ? 0 : 8, gap: 4}}>
        {mode !== 'read' && source}
        {mode !== 'source' && <View style={{flex: 1}}>
          <Markdown value={preview} origin={workspace.api.origin} wiki={name => void openWiki(name).catch(() => {})}
            toggle={mode === 'preview' ? (offset, checked) => {
              const body = current.current.body;
              if (body === preview && /^\[[ xX]\]$/.test(body.slice(offset, offset + 3))) {
                change({...current.current, body: body.slice(0, offset) + (checked ? '[x]' : '[ ]') + body.slice(offset + 3)});
              }
            } : undefined}/>
        </View>}
      </View>
      {mode !== 'read' && <View style={{padding: 7}}><GlassToolbar actions={toolbar}/></View>}
    </KeyboardAvoidingView>
    {history && <GlassBottomSheet title="Revision history" close={() => setHistory(undefined)}>
      {!history.length && <Copy>No previous revisions.</Copy>}
      {history.map(item => <GlassButton key={item.revision} label={'Revision ' + item.revision + ' · ' + new Date(item.updatedAt).toLocaleString()}
        onPress={() => Alert.alert('Restore this revision?', 'The restored text will be saved as a new revision.', [
          {text: 'Cancel', style: 'cancel'}, {text: 'Restore', onPress: () => {
            change({title: item.data.title, body: item.data.body});
            setHistory(undefined); setMode('source'); void flush().catch(() => {});
          }},
        ])}/>)}
    </GlassBottomSheet>}
    {language && <GlassBottomSheet title="Code language" close={() => setLanguage(false)}>
      {['text', 'go', 'typescript', 'javascript', 'python', 'json', 'bash', 'sql', 'yaml', 'mermaid'].map(item =>
        <GlassButton key={item} label={item} onPress={() => {setLanguage(false); insert('\n```' + item + '\n', '\n```\n');}}/>)}
    </GlassBottomSheet>}
    {link && <GlassBottomSheet title="Insert link" close={() => setLink(false)}>
      <Field label="HTTPS address" keyboardType="url" autoCapitalize="none" value={linkURL} onChangeText={setLinkURL}/>
      <Button label="Insert" disabled={!/^https:\/\/[^\s)]+$/i.test(linkURL)} onPress={() => {setLink(false); insert('[', '](' + linkURL + ')', 'link');}}/>
      <Button label="Insert internal link" secondary onPress={() => {setLink(false); insert('[[', ']]', 'Note title');}}/>
    </GlassBottomSheet>}
    {table && <GlassBottomSheet title="Edit table" close={() => setTable(undefined)}>
      {table.rows.map((row, i) => <View key={i} style={{flexDirection: 'row', gap: 6, flexWrap: 'wrap'}}>
        {row.map((cell, j) => <View key={j} style={{flex: 1, minWidth: 85}}><Field label={i ? 'Row ' + i + ', cell ' + (j + 1) : 'Header ' + (j + 1)}
          value={cell} onChangeText={value => setTable(previous => previous && ({...previous,
            rows: previous.rows.map((r, y) => y === i ? r.map((c, x) => x === j ? value : c) : r)}))}/></View>)}
      </View>)}
      <GlassButton label="Add row" disabled={table.rows.length >= 80} onPress={() => setTable({...table, rows: [...table.rows, (table.rows[0] ?? []).map(() => '')]})}/>
      <GlassButton label="Add column" disabled={(table.rows[0]?.length ?? 0) >= 16}
        onPress={() => setTable({...table, rows: table.rows.map(row => [...row, ''])})}/>
      <Button label="Apply table" onPress={() => {
        const body = current.current.body;
        change({...current.current, body: body.slice(0, table.start) + '\n' + tableMarkdown(table.rows) + '\n' + body.slice(table.end)});
        setTable(undefined);
      }}/>
    </GlassBottomSheet>}
  </Screen>;
}

export default function NoteScreen() {
  const {id, edit} = useLocalSearchParams<{id: string; edit?: string}>();
  const read = useCallback((db: WorkspaceDB) => db.get('notes', id), [id]);
  const {data, loading, error} = useLocal(read, null);
  if (data) return <Editor key={id} record={data} initiallyEditing={edit === '1'}/>;
  return <Screen><Header title="Note" back/><View style={{padding: 16}}><Copy>{error || (loading ? 'Opening note…' : 'This note is unavailable.')}</Copy></View></Screen>;
}
