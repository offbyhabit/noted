import {fromMarkdown} from 'mdast-util-from-markdown';
import {gfmFromMarkdown} from 'mdast-util-gfm';
import {mathFromMarkdown} from 'mdast-util-math';
import {gfm} from 'micromark-extension-gfm';
import {math} from 'micromark-extension-math';
import type {Node} from 'mdast';

export type MarkdownNode = Node & {
  children?: MarkdownNode[]; value?: string; url?: string; alt?: string; identifier?: string;
  lang?: string; depth?: number; ordered?: boolean; start?: number; checked?: boolean | null;
};

export function parseMarkdown(value: string) {
  return fromMarkdown(value, {
    extensions: [gfm(), math()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  }) as MarkdownNode;
}

export function safeDocumentURL(raw: string | undefined, origin: string, image = false) {
  if (!raw || /[\u0000-\u0020\u007f\\]/.test(raw) || raw.startsWith('//')) return null;
  try {
    const url = new URL(raw, origin);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' || (!image && url.protocol === 'mailto:')) return url.href;
  } catch {}
  return null;
}

export type Selection = {start: number; end: number};
export function replaceSelection(value: string, selection: Selection, prefix: string, suffix = '', placeholder = '') {
  const start = Math.min(value.length, selection.start);
  const end = Math.min(value.length, selection.end);
  const selected = value.slice(start, end) || placeholder;
  return {body: value.slice(0, start) + prefix + selected + suffix + value.slice(end),
    selection: {start: start + prefix.length, end: start + prefix.length + selected.length}};
}

export function tableMarkdown(rows: string[][]) {
  const cells = (row: string[]) => '| ' + row.map(cell => cell.replace(/(?<!\\)\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ') + ' |';
  return [cells(rows[0] ?? []), cells((rows[0] ?? []).map(() => '---')), ...rows.slice(1).map(cells)].join('\n');
}
