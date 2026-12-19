import {randomUUID} from 'expo-crypto';
import {router} from 'expo-router';
import {History, MessageSquare, Plus, SlidersHorizontal, Trash2} from 'lucide-react-native';
import {useEffect, useRef, useState} from 'react';
import {Alert, FlatList, KeyboardAvoidingView, Platform, View} from 'react-native';
import {defaultSelection, SelectionSheet, Sources, useProviders, type Context, type Conversation, type Detail, type Message} from '../../src/ai';
import {readEvents} from '../../src/events';
import {EntryRow, Header, noteRoute, Section} from '../../src/explorer';
import {GlassBottomSheet, GlassButton} from '../../src/glass';
import {Markdown} from '../../src/markdown';
import {newNote} from '../../src/model';
import {Button, Copy, ErrorMessage, Field, Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

const path = '/ai/conversations';

export default function AI() {
  const space = useWorkspace();
  const api = space.api;
  const {providers, ready, error: providerError} = useProviders();
  const [list, setList] = useState<Conversation[]>([]);
  const [detail, setDetail] = useState<Detail>();
  const [selection, setSelection] = useState(defaultSelection);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [settings, setSettings] = useState(false);
  const [context, setContext] = useState<Context>();
  const [live, setLive] = useState('');
  const control = useRef<AbortController | undefined>(undefined);
  const feed = useRef<FlatList<Message>>(null);

  useEffect(() => {
    const abort = new AbortController();
    void api.get<Conversation[]>(path, abort.signal).then(setList).catch(cause => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not open conversations.');
    });
    return () => {abort.abort(); control.current?.abort();};
  }, [api]);

  async function open(id: string) {
    try {
      const value = await api.get<Detail>(path + '/' + id);
      setDetail(value); setSelection(value.selection); setHistory(false);
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not open conversation.');}
  }

  async function loadMore() {
    const last = list.at(-1);
    if (!last) return;
    try {
      const next = await api.get<Conversation[]>(path + '?after=' + encodeURIComponent(last.id));
      setList(previous => [...previous, ...next.filter(thread => !previous.some(item => item.id === thread.id))]);
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not load conversations.');}
  }

  async function send() {
    if (!question.trim() || !selection.model || !selection.providerId || control.current) return;
    const abort = new AbortController();
    control.current = abort;
    const text = question.trim();
    setQuestion(''); setError(''); setBusy(true); setLive('');
    let id = detail?.id;
    let completed = false;
    let buffered = '';
    let emitTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!id) {
        const conversation = await api.write<Conversation>('POST', path);
        id = conversation.id;
        setDetail({...conversation, messages: []}); setList(previous => [conversation, ...previous]);
      }
      await readEvents(api, path + '/' + id + '/stream', abort.signal, (name, payload) => {
        const value = JSON.parse(payload) as {error?: string; text?: string; message?: Message; user?: Message};
        if (name === 'error') throw new Error(value.error || 'Generation failed.');
        if (name === 'delta') {
          buffered += value.text ?? '';
          if (!emitTimer) emitTimer = setTimeout(() => {emitTimer = undefined; setLive(buffered);}, 80);
        }
        if (name === 'start' && value.user) {
          const user = value.user;
          setDetail(previous => previous && {...previous, messages: [...previous.messages, user]});
        }
        if (name === 'done') {completed = true; return false;}
      }, {...selection, text, requestId: randomUUID()});
      if (!completed && !abort.signal.aborted) throw new Error('The connection closed before generation finished.');
    } catch (cause) {
      if (!abort.signal.aborted) {setError(cause instanceof Error ? cause.message : 'Generation failed.'); setQuestion(text);}
    } finally {
      clearTimeout(emitTimer);
      if (id) {
        try {
          const saved = await api.get<Detail>(path + '/' + id);
          setDetail(saved);
          setList(previous => previous.map(thread => thread.id === saved.id ? saved : thread));
          setLive('');
        } catch {setLive(buffered);}
      }
      if (control.current === abort) {control.current = undefined; setBusy(false);}
    }
  }

  function saveNote(message: Message) {
    const id = randomUUID();
    const title = (detail?.title ?? 'Local AI response').slice(0, 140);
    void space.save({kind: 'notes', recordId: id, base: 0, data: {...newNote(), title, body: message.text}})
      .then(() => router.push(noteRoute(id))).catch(() => setError('Could not save the note.'));
  }
  function remove() {
    if (!detail) return;
    const id = detail.id;
    Alert.alert('Delete conversation?', 'This removes its history from your workspace.', [
      {text: 'Cancel', style: 'cancel'}, {text: 'Delete', style: 'destructive', onPress: () => {
        void api.write('DELETE', path + '/' + id).then(() => {
          setDetail(undefined); setList(previous => previous.filter(row => row.id !== id));
        }).catch(() => setError('Could not delete conversation.'));
      }},
    ]);
  }
  return <Screen>
    <KeyboardAvoidingView style={{flex: 1}} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Local AI" back subtitle={detail?.title} actions={<>
        <GlassButton label="Conversation history" icon={History} disabled={busy} onPress={() => setHistory(true)}/>
        <GlassButton label="New conversation" icon={Plus} disabled={busy} onPress={() => {setDetail(undefined); setQuestion(''); setLive('');}}/>
        <GlassButton label="Model and context" icon={SlidersHorizontal} disabled={busy} onPress={() => setSettings(true)}/>
      </>}/>
      <View style={{paddingHorizontal: 12}}>
        {!!error && <ErrorMessage>{error}</ErrorMessage>}{!!providerError && <ErrorMessage>{providerError}</ErrorMessage>}
        {ready && !providers.length && <Copy>Local generation is unavailable for this workspace. Existing conversations can still be read.</Copy>}
      </View>
      <FlatList ref={feed} data={detail?.messages ?? []} keyExtractor={message => message.id}
        onContentSizeChange={() => {if (busy) feed.current?.scrollToEnd({animated: false});}}
        contentContainerStyle={{padding: 14, gap: 16}} keyboardShouldPersistTaps="handled"
        renderItem={({item}) => <Section title={item.role === 'user' ? 'You' : item.model || 'Local assistant'}>
          <Markdown value={item.text} origin={api.origin} nested/>
          {!!item.error && <ErrorMessage>{item.error}</ErrorMessage>}
          {item.context && <GlassButton label={'Inspect context · ' + item.context.sources.length + ' sources'} onPress={() => setContext(item.context)}/>}
          {item.role === 'assistant' && item.text && <GlassButton label="Save response as note" onPress={() => saveNote(item)}/>}
        </Section>}
        ListFooterComponent={live ? <Section title="Local assistant"><Markdown value={live} origin={api.origin} nested/></Section> : undefined}/>
      {!!providers.length && <View style={{padding: 12, gap: 5}}>
        {!selection.model && <GlassButton label="Select a model" onPress={() => setSettings(true)}/>}
        <Field label="Ask a question" value={question} editable={!busy} multiline maxLength={4000}
          style={{maxHeight: 110}} onChangeText={setQuestion}/>
        {busy ? <Button label="Stop generation" secondary onPress={() => control.current?.abort()}/> :
          <Button label="Send" disabled={!question.trim() || !selection.model} onPress={() => void send()}/>}
      </View>}
    </KeyboardAvoidingView>
    {history && <GlassBottomSheet title="Conversations" close={() => setHistory(false)}>
      {list.map(thread => <EntryRow icon={MessageSquare} key={thread.id} title={thread.title} onPress={() => void open(thread.id)}/>)}
      {list.length >= 30 && <Button label="Load more" secondary onPress={() => void loadMore()}/>}
      {detail && <GlassButton label="Delete current conversation" icon={Trash2} danger showLabel onPress={remove}/>}
    </GlassBottomSheet>}
    {settings && <SelectionSheet title="Model and context" providers={providers} selection={selection} onChange={setSelection} close={() => setSettings(false)}/>}
    {context && <GlassBottomSheet title="Response context" close={() => setContext(undefined)}><Sources context={context}/></GlassBottomSheet>}
  </Screen>;
}
