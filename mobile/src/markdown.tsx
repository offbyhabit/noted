import hljs from 'highlight.js/lib/core';
import go from 'highlight.js/lib/languages/go';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import yaml from 'highlight.js/lib/languages/yaml';
import {memo, useMemo} from 'react';
import {FlatList, Image, Linking, Pressable, ScrollView, Text, View} from 'react-native';
import {parseMarkdown, safeDocumentURL, type MarkdownNode} from './markdown-source';
import {useTheme} from './theme';

for (const [name, grammar] of Object.entries({go, bash, javascript, json, python, sql, typescript, yaml})) hljs.registerLanguage(name, grammar);

type RenderOptions = {
  definitions: Map<string, MarkdownNode>; origin: string; wiki?: (name: string) => void;
  toggle?: (offset: number, value: boolean) => void; source: string;
};
const displayMath = (value: string) => value.replace(/\\(alpha|beta|gamma|delta|theta|lambda|pi|sigma|infty|sum|int|times|cdot|leq|geq|neq)\b/g,
  (original, name: string) => ({alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', pi: 'π', sigma: 'σ',
    infty: '∞', sum: '∑', int: '∫', times: '×', cdot: '·', leq: '≤', geq: '≥', neq: '≠'}[name] ?? original))
  .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)⁄($2)');

function Wiki({value, open}: {value: string; open?: (value: string) => void}) {
  const t = useTheme();
  return value.split(/(\[\[[^\]\n]+\]\])/g).map((part, i) => {
    if (!open || !part.startsWith('[[') || !part.endsWith(']]')) return part;
    const [name, alias] = part.slice(2, -2).split('|');
    return name ? <Text key={i} accessibilityRole="link" onPress={() => open(name)} style={{color: t.accent, textDecorationLine: 'underline'}}>{alias || name}</Text> : part;
  });
}

function Inline({node, options}: {node: MarkdownNode; options: RenderOptions}) {
  const t = useTheme();
  const children = node.children?.map((child, index) => <Inline node={child} key={index} options={options}/>);
  const value = node.value ?? '';
  switch (node.type) {
    case 'text': return <Wiki value={value} open={options.wiki}/>;
    case 'strong': return <Text style={{fontWeight: '700'}}>{children}</Text>;
    case 'emphasis': return <Text style={{fontStyle: 'italic'}}>{children}</Text>;
    case 'delete': return <Text style={{textDecorationLine: 'line-through'}}>{children}</Text>;
    case 'inlineCode': return <Text style={{fontFamily: 'monospace', backgroundColor: t.raised, color: t.accent}}>{value}</Text>;
    case 'inlineMath': return <Text accessibilityLabel={value} style={{fontStyle: 'italic'}}>{displayMath(value)}</Text>;
    case 'break': return '\n';
    case 'footnoteReference': return <Text style={{color: t.accent}}>{'[' + node.identifier + ']'}</Text>;
    case 'link':
    case 'linkReference': {
      const url = safeDocumentURL(node.url ?? options.definitions.get(node.identifier ?? '')?.url, options.origin);
      return url ? <Text accessibilityRole="link" style={{color: t.accent, textDecorationLine: 'underline'}}
        onPress={() => void Linking.openURL(url).catch(() => {})}>{children}</Text> : children;
    }
    case 'image':
    case 'imageReference': return <Text style={{color: t.muted}}>{node.alt || 'Image'}</Text>;
    case 'html': return null;
    default: return children ?? value;
  }
}

function Diagram({value}: {value: string}) {
  const t = useTheme();
  const lines = value.trim().split('\n');
  if (!/^(graph|flowchart)\s+(TD|TB|BT|LR|RL)\s*;?$/i.test(lines[0] ?? '')) return null;
  const edges = lines.slice(1).filter(line => line.trim() && !line.trim().startsWith('%%')).slice(0, 40);
  const endpoint = '[\\w-]+(?:\\[([^\\]]+)\\])?';
  const pattern = new RegExp('^\\s*(' + endpoint + ')\\s*-->\\s*(' + endpoint + ')\\s*;?\\s*$');
  const links = edges.map(edge => pattern.exec(edge));
  if (!links.length || links.some(link => !link)) return null;
  return <View accessibilityLabel="Mermaid flowchart" style={{backgroundColor: t.raised, borderRadius: 10, padding: 12, gap: 8}}>
    {links.map((link, index) => <View key={index} style={{flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
      <Text style={{color: t.text, backgroundColor: t.surface, padding: 7, borderRadius: 5}}>{link?.[2] ?? link?.[1]}</Text>
      <Text style={{color: t.accent}}>→</Text>
      <Text style={{color: t.text, backgroundColor: t.surface, padding: 7, borderRadius: 5}}>{link?.[4] ?? link?.[3]}</Text>
    </View>)}
  </View>;
}

function Code({node}: {node: MarkdownNode}) {
  const t = useTheme();
  const value = node.value ?? '';
  const language = node.lang ?? '';
  const parts = useMemo(() => {
    if (!hljs.getLanguage(language) || value.length > 24_000) return null;
    const rendered = hljs.highlight(value, {language, ignoreIllegals: true}).value;
    const spans: string[] = [];
    return rendered.split(/(<span class="[^"]+">|<\/span>)/g).flatMap(part => {
      if (part.startsWith('<span class="')) {spans.push(part.slice(13, -2)); return [];}
      if (part === '</span>') {spans.pop(); return [];}
      const text = part.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (entity, key: string) =>
        ({amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'"}[key] ?? entity));
      return [{text, token: spans.at(-1) ?? ''}];
    });
  }, [value, language]);
  const code = t.appearance.code;
  const backgroundColor = code === 'forest' ? (t.dark ? '#252e29' : '#eff4f1') :
    code === 'paper' ? (t.dark ? '#302820' : '#f6efe6') : t.raised;
  return <View style={{gap: 5}}>
    {language === 'mermaid' && <Diagram value={value}/>}
    <ScrollView horizontal style={{backgroundColor, borderRadius: 9}} contentContainerStyle={{padding: 12}}>
      <Text selectable style={{color: t.text, fontFamily: 'monospace', fontSize: Math.max(12, t.appearance.fontSize - 2)}}>
        {parts ? parts.map(({text, token}, index) => <Text key={index} style={{color:
          /string|regexp/.test(token) ? t.positive : /comment/.test(token) ? t.muted : token ? t.accent : t.text}}>{text}</Text>) : value}
      </Text>
    </ScrollView>
  </View>;
}

function Block({node, options}: {node: MarkdownNode; options: RenderOptions}) {
  const t = useTheme();
  const size = t.appearance.fontSize;
  const ink = {color: t.text, fontSize: size, lineHeight: Math.round(size * t.appearance.lineHeight)};
  const inline = (children = node.children) => children?.map((child, index) => <Inline key={index} node={child} options={options}/>);
  const blocks = () => node.children?.map((child, index) => <Block key={index} node={child} options={options}/>);
  switch (node.type) {
    case 'heading': return <Text accessibilityRole="header" selectable style={{...ink, fontSize: size + Math.max(2, 12 - (node.depth ?? 1) * 2), fontWeight: '700'}}>{inline()}</Text>;
    case 'paragraph': {
      const children = node.children ?? [];
      const hasImage = children.some(child => child.type === 'image' || child.type === 'imageReference');
      return hasImage ? <View style={{gap: 5}}>{children.map((child, index) => {
        if (child.type !== 'image' && child.type !== 'imageReference') return <Text selectable key={index} style={ink}><Inline node={child} options={options}/></Text>;
        const uri = safeDocumentURL(child.url ?? options.definitions.get(child.identifier ?? '')?.url, options.origin, true);
        return uri ? <Image key={index} source={{uri}} resizeMode="contain" accessibilityLabel={child.alt || 'Image'}
          style={{width: '100%', height: 200, borderRadius: 8, backgroundColor: t.raised}}/> :
          <Text key={index} style={ink}>{child.alt || 'Image unavailable'}</Text>;
      })}</View> : <Text selectable style={ink}>{inline()}</Text>;
    }
    case 'blockquote': return <View style={{borderLeftWidth: 3, borderLeftColor: t.accent, paddingLeft: 12, gap: 8}}>{blocks()}</View>;
    case 'list': return <View style={{gap: 4}}>{node.children?.map((item, i) => {
      const start = item.position?.start.offset;
      const offset = start === undefined ? -1 : start + (options.source.slice(start).match(/^\s*(?:[-+*]|\d+[.)])\s+/)?.[0].length ?? 0);
      const checked = item.checked;
      return <View key={i} style={{flexDirection: 'row', gap: 8}}>
        {typeof checked === 'boolean' ?
          <Pressable disabled={!options.toggle} accessibilityRole="checkbox" accessibilityState={{checked}}
            accessibilityLabel={checked ? 'Completed task' : 'Incomplete task'} hitSlop={9}
            onPress={() => options.toggle?.(offset, !checked)}><Text style={{...ink, color: t.accent}}>{checked ? '☑' : '☐'}</Text></Pressable> :
          <Text style={ink}>{node.ordered ? (node.start ?? 1) + i + '.' : '•'}</Text>}
        <View style={{flex: 1, gap: 4}}>{item.children?.map((child, index) => <Block key={index} node={child} options={options}/>)}</View>
      </View>;
    })}</View>;
    case 'table': {
      const cols = node.children?.[0]?.children?.length ?? 0;
      return <ScrollView horizontal contentContainerStyle={{minWidth: Math.min(cols, 2) * 118}}>
        <View style={{borderWidth: 1, borderColor: t.line, borderRadius: 8, overflow: 'hidden'}}>
          {node.children?.map((row, i) => <View key={i} style={{flexDirection: 'row', backgroundColor: i === 0 ? t.raised : t.surface}}>
            {row.children?.map((cell, j) => <Text selectable key={j} style={{...ink, width: 145, padding: 8,
              borderRightWidth: 1, borderBottomWidth: 1, borderColor: t.line, fontWeight: i === 0 ? '700' : '400'}}>{inline(cell.children)}</Text>)}
          </View>)}
        </View>
      </ScrollView>;
    }
    case 'code': return <Code node={node}/>;
    case 'math': return <ScrollView horizontal contentContainerStyle={{padding: 10}}>
      <Text selectable accessibilityLabel={node.value} style={{...ink, fontStyle: 'italic'}}>{displayMath(node.value ?? '')}</Text>
    </ScrollView>;
    case 'footnoteDefinition': return <View style={{gap: 5}}><Text style={ink}>{'[' + node.identifier + ']'}</Text>{blocks()}</View>;
    case 'thematicBreak': return <View style={{height: 1, backgroundColor: t.line, marginVertical: 6}}/>;
    case 'html':
    case 'definition': return null;
    default: return <Text style={ink}>{node.value ?? inline()}</Text>;
  }
}

export const Markdown = memo(function Markdown({value, origin, wiki, toggle, nested = false}: {
  value: string; origin: string; wiki?: (name: string) => void; toggle?: RenderOptions['toggle']; nested?: boolean;
}) {
  const root = useMemo(() => parseMarkdown(value), [value]);
  const nodes = root.children ?? [];
  const definitions = useMemo(() => {
    const result = new Map<string, MarkdownNode>();
    const visit = (node: MarkdownNode) => {
      if (node.type === 'definition' && node.identifier) result.set(node.identifier, node);
      node.children?.forEach(visit);
    };
    visit(root);
    return result;
  }, [root]);
  const options = {definitions, origin, wiki, toggle, source: value};
  if (nested) return <View style={{gap: 9}}>{nodes.map((node, i) => <Block key={i} node={node} options={options}/>)}</View>;
  return <FlatList data={nodes} keyExtractor={(node, index) => String(node.position?.start.offset ?? index)}
    keyboardShouldPersistTaps="handled" initialNumToRender={12} windowSize={7}
    contentContainerStyle={{padding: 16, paddingBottom: 36, gap: 11}}
    renderItem={({item}) => <Block node={item} options={options}/>}/>;
});
