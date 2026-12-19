import assert from 'node:assert/strict';
import test from 'node:test';
import {parseMarkdown, replaceSelection, safeDocumentURL, tableMarkdown} from '../src/markdown-source';

test('parses nested formatting, GFM tables, tasks, code, HTML, and mathematics without rewriting source', () => {
  const input = '# Notes\r\n\r\n> **Strong** and `inline`\r\n\r\n- [x] task\r\n  - nested\r\n\r\n| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\n```go\r\nfunc main() {}\r\n```\r\n\r\n$$\r\nE=mc^2\r\n$$\r\n\r\n<script>alert(1)</script>\r\n';
  const ast = parseMarkdown(input);
  assert.deepEqual(ast.children?.map(node => node.type), ['heading', 'blockquote', 'list', 'table', 'code', 'math', 'html']);
  assert.equal(ast.children?.[2]?.children?.[0]?.checked, true);
  assert.equal(ast.children?.[2]?.children?.[0]?.children?.[1]?.type, 'list');
  assert.equal(ast.children?.[4]?.lang, 'go');
  assert.equal(ast.children?.[5]?.value, 'E=mc^2');
});

test('keeps formatting edits within the selection and rejects unsafe document URL schemes', () => {
  const text = 'first\r\nsecond\n';
  assert.deepEqual(replaceSelection(text, {start: 7, end: 13}, '**', '**'), {
    body: 'first\r\n**second**\n', selection: {start: 9, end: 15},
  });
  const table = tableMarkdown([['Name', 'Value'], ['a|b', '`literal`']]);
  assert.equal(parseMarkdown(table).children?.[0]?.type, 'table');
  for (const scheme of ['javascript:foo', 'file:///foo', 'data:image/png,foo', '//other.test/foo', 'http://example.test']) {
    assert.equal(safeDocumentURL(scheme, 'https://noted.example.test'), null);
  }
  assert.equal(safeDocumentURL('https://example.test/picture.png', 'https://noted.example.test', true), 'https://example.test/picture.png');
});
