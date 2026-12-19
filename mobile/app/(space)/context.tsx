import {SlidersHorizontal} from 'lucide-react-native';
import {useState} from 'react';
import {ScrollView} from 'react-native';
import {defaultSelection, SelectionSheet, Sources, type Preview} from '../../src/ai';
import {Header, Section} from '../../src/explorer';
import {GlassButton} from '../../src/glass';
import {Button, Copy, ErrorMessage, Field, Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

export default function Playground() {
  const api = useWorkspace().api;
  const [selection, setSelection] = useState(defaultSelection);
  const [show, setShow] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function inspect() {
    setBusy(true); setError('');
    try {setResult(await api.write<Preview>('POST', '/ai/context', {...selection, text: query.trim()}));}
    catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not retrieve context.');}
    finally {setBusy(false);}
  }
  return <Screen>
    <Header title="Context Playground" back actions={<GlassButton label="Retrieval settings" icon={SlidersHorizontal} onPress={() => setShow(true)}/>}/>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: 16, gap: 12}}>
      <Field label="Question" value={query} onChangeText={setQuery} multiline maxLength={4000}/>
      <Button label="Retrieve context" busy={busy} disabled={!query.trim()} onPress={() => void inspect()}/>
      {!!error && <ErrorMessage>{error}</ErrorMessage>}
      {result && <>
        <Section title="Retrieved sources"><Copy>{result.context.diagnostics.mode + ' · ' + result.context.diagnostics.estimatedContextTokens + ' tokens'}</Copy>
          <Sources context={result.context}/></Section>
        <Section title="Prompt">{result.prompt.map((message, index) => <Copy key={index}>{message.role + '\n' + message.content}</Copy>)}</Section>
      </>}
    </ScrollView>
    {show && <SelectionSheet title="Retrieval settings" selection={selection} onChange={setSelection} close={() => setShow(false)} retrievalOnly/>}
  </Screen>;
}
