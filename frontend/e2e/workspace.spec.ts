import { expect, test, type Page } from '@playwright/test'

const password = 'a safe Playwright test passphrase'
async function register(page: Page, prefix: string) {
  const email = prefix + Date.now() + '@noted.test'
  await page.goto('/register')
  await page.getByLabel('Display name').fill('Jamie Tester')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.locator('.sync-indicator')).toHaveText('Synced')
  return email
}
async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.locator('.sync-indicator')).toHaveText('Synced')
}
async function writeNote(page: Page, title: string, body: string) {
  await page.getByRole('button', { name: 'New note', exact: true }).first().click()
  await page.getByLabel('Note title', { exact: true }).fill(title)
  await page.getByRole('textbox', { name: 'Markdown source' }).fill(body)
  await expect(page.locator('.sync-indicator')).toHaveText('Synced')
}
test('Markdown, safe rendering, notebook organization, appearance, and mind map', async ({ page }) => {
  await register(page, 'writing')
  await writeNote(page, 'Field notebook', '## Rosemary\n\n- [x] Sketch beds\n\n$x^2$\n\n```js\nconst plant = "rosemary";\n```\n\n```mermaid\ngraph LR\nA[Seeds] --> B[Garden]\n```\n\n<script>console.log("raw html marker")</script>')
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Rosemary' })).toBeVisible()
  await expect(page.locator('.markdown .katex')).toBeVisible()
  await expect(page.locator('.markdown .syntax-keyword').filter({ hasText: /^const$/ })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Mermaid diagram' })).toBeVisible()
  await expect(page.locator('.markdown script')).toHaveCount(0)
  await page.getByRole('button', { name: 'New notebook', exact: true }).click()
  await page.getByLabel('Name', { exact: true }).fill('Garden journal')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'All notes', exact: true }).click()
  await page.getByRole('button', { name: /Field notebook/ }).click()
  const picker = page.getByLabel('Move note to notebook')
  await picker.selectOption({ label: 'Garden journal' })
  await page.getByRole('button', { name: 'Add favorite' }).click()
  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: 'Search notes and commands' }).fill('Rosemary')
  await expect(page.getByRole('dialog', { name: 'Search and commands' }).getByRole('button', { name: /Field notebook/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Mind maps', exact: true }).click()
  await page.getByRole('region', { name: 'Mind maps', exact: true }).getByRole('button', { name: 'New mind map', exact: true }).click()
  await page.locator('.thought-root').click()
  await page.getByRole('button', { name: 'Add node' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
  await page.getByRole('textbox', { name: 'Node label' }).fill('Seed checklist')
  await page.getByRole('textbox', { name: 'Node label' }).press('Enter')
  await page.getByLabel('Linked note').selectOption({ label: 'Field notebook' })
  await expect(page.getByRole('button', { name: 'Open note' })).toBeVisible()
  await page.getByRole('button', { name: 'Automatic layout' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('button', { name: 'Redo' }).click()
  await page.getByLabel('Export map').click()
  const png = page.waitForEvent('download', { timeout: 10_000 })
  await page.getByRole('button', { name: 'Export PNG' }).click()
  expect((await png).suggestedFilename()).toMatch(/\.png$/)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: /Parchment/ }).click()
  await expect(page.locator('.workspace')).toHaveAttribute('data-accent', 'clay')
  await expect(page.locator('.sync-indicator')).toHaveText('Synced')
  await page.reload()
  await expect(page.locator('.workspace')).toHaveAttribute('data-accent', 'clay')
})
test('two devices preserve a concurrent offline edit, resolve it, and sync deletion', async ({ page, browser, context }) => {
  const email = await register(page, 'sync')
  await writeNote(page, 'Shared journal', 'Starting text')
  const other = await browser.newContext()
  const peer = await other.newPage()
  await signIn(peer, email)
  await expect(peer.getByRole('button', { name: /Shared journal/ })).toBeVisible()
  await page.getByRole('button', { name: /Shared journal/ }).click()
  await peer.getByRole('button', { name: /Shared journal/ }).click()
  await context.setOffline(true)
  await expect(page.locator('.sync-indicator')).toHaveText('Offline')
  await page.getByRole('textbox', { name: 'Markdown source' }).fill('Offline writing to keep')
  await expect(page.locator('.sync-indicator')).toHaveText('Offline')
  await peer.getByRole('textbox', { name: 'Markdown source' }).fill('Server writing to keep')
  await expect(peer.locator('.sync-indicator')).toHaveText('Synced')
  await context.setOffline(false)
  await expect(page.locator('.sync-indicator')).toContainText('Conflict detected')
  await page.locator('.sync-indicator').click()
  const dialog = page.getByRole('dialog', { name: 'Synchronization' })
  await expect(dialog.locator('pre').first()).toContainText('Offline writing to keep')
  await expect(dialog.locator('pre').last()).toContainText('Server writing to keep')
  await dialog.getByRole('button', { name: 'Keep both' }).click()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await expect(peer.getByRole('button', { name: /Shared journal \(conflict copy\)/ })).toBeVisible()
  await peer.getByRole('button', { name: /Shared journal \(conflict copy\)/ }).click()
  await peer.getByLabel('Note actions').click()
  await peer.getByRole('button', { name: 'Move to trash' }).click()
  await peer.getByRole('button', { name: 'Trash', exact: true }).click()
  await peer.getByRole('button', { name: /^Shared journal \(conflict copy\)/ }).click()
  await peer.getByRole('group', { name: 'Trashed note actions' }).getByRole('button', { name: 'Delete permanently' }).click()
  await peer.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(peer.locator('.sync-indicator')).toHaveText('Synced')
  await page.getByRole('button', { name: 'Trash', exact: true }).click()
  await expect(page.getByText('Trash is empty')).toBeVisible()
  await other.close()
})
test('small screens fit the landing, menu, and note editor', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Mind maps' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.goto('/register')
  await page.getByLabel('Display name').fill('Mobile Tester')
  await page.getByLabel('Email address').fill('mobile' + Date.now() + '@noted.test')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('button', { name: 'New note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Note title' }).fill('Mobile draft')
  await page.getByRole('textbox', { name: 'Markdown source' }).fill('Works on a narrow viewport.')
  await expect(page.locator('.workspace-top').getByRole('button', { name: 'Synced' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to notes' }).click()
  await expect(page.getByRole('button', { name: /Mobile draft/ })).toBeVisible()
})

test('pane layout persists and collection tools keep notes editable', async ({ page }) => {
  await register(page, 'layout')
  await writeNote(page, 'Integration reference', '## API\n\nReference details.')
  await page.getByRole('searchbox', { name: 'Search this collection' }).fill('Integration')
  await expect(page.getByRole('button', { name: /^Integration reference/ })).toBeVisible()
  await page.getByRole('button', { name: 'Grid view' }).click()
  await expect(page.locator('.explorer-items')).toHaveClass(/is-grid/)
  await page.getByRole('button', { name: 'Select multiple notes' }).click()
  await page.getByRole('checkbox', { name: 'Select Integration reference' }).check()
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible()
  await page.getByLabel('Selected note actions').click()
  await page.getByRole('button', { name: 'Add favorites', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Remove favorite' })).toBeVisible()
  await page.getByRole('button', { name: 'Outline and backlinks', exact: true }).click()
  await expect(page.getByRole('button', { name: 'API', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close outline', exact: true }).click()
  const resize = page.getByRole('separator', { name: 'Resize note explorer' })
  const resizedWidth = String(Number(await resize.getAttribute('aria-valuenow')) + 32)
  await resize.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await expect(resize).toHaveAttribute('aria-valuenow', resizedWidth)
  await page.getByRole('button', { name: 'Collapse navigation', exact: true }).click()
  await page.reload()
  await expect(page.locator('.workspace')).toHaveClass(/sidebar-collapsed/)
  await expect(resize).toHaveAttribute('aria-valuenow', resizedWidth)
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
  await page.getByRole('button', { name: /^Integration reference/ }).click()
  await page.getByRole('button', { name: 'Live', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Markdown source' })
  await editor.fill('## API\n\nSelect this text')
  await editor.press('End')
  await editor.press('Shift+Home')
  await page.getByRole('group', { name: 'Markdown formatting' }).getByRole('button', { name: 'Bold', exact: true }).click()
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(page.locator('.markdown strong')).toHaveText('Select this text')
})

test('guest synchronization preview displays what has reached the other device', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('tab', { name: 'Sync', exact: true }).click()
  const preview = page.getByRole('tabpanel', { name: 'Sync' })
  await preview.getByRole('button', { name: 'Go offline', exact: true }).click()
  await preview.getByRole('textbox', { name: 'Markdown source' }).fill('Production is ready. See [[Service architecture]].')
  await expect(preview.locator('.reading-pane')).not.toContainText('Production is ready.')
  await preview.getByRole('button', { name: 'Reconnect', exact: true }).click()
  await expect(preview.locator('.reading-pane')).toContainText('Production is ready.')
  await preview.getByRole('button', { name: 'Service architecture', exact: true }).click()
  await expect(page.getByRole('tabpanel', { name: 'Notes' }).getByRole('textbox', { name: 'Note title' })).toHaveValue('Service architecture')
})

test('appearance overrides and native search diagnostics', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await register(page, 'appearance')
  await page.locator('.sidebar-footer').getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Graphite', exact: true }).click()
  await expect(page.locator('.workspace')).toHaveAttribute('data-scheme', 'dark')
  await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', 'rgb(24, 25, 28)')
  await expect(page.locator('.appearance-sample-sheet')).toHaveCSS('background-color', 'rgb(32, 33, 36)')
  await page.getByLabel('Sidebar background', { exact: true }).fill('#dddddd')
  await expect(page.getByRole('alert')).toContainText('more text contrast')
  await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', 'rgb(24, 25, 28)')
  await page.getByLabel('Sidebar background', { exact: true }).fill('#232426')
  await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', 'rgb(35, 36, 38)')
  await expect(page.locator('.sync-indicator')).toHaveText('Synced')
  await page.reload()
  await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', 'rgb(35, 36, 38)')
  await page.locator('.sidebar-footer').getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', 'rgb(246, 247, 249)')

  await test.step('Search diagnostics track native search results on desktop and mobile', async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await writeNote(page, 'Café replication', 'Connection retry strategy for databases')
    await page.keyboard.press('Control+k')
    const search = page.getByRole('textbox', { name: 'Search notes and commands' })
    await search.fill('cafe repli')
    await expect(page.getByRole('dialog', { name: 'Search and commands' }).getByRole('button', { name: /Café replication/ })).toBeVisible()
    await search.fill('Search diagnostics')
    await page.getByRole('button', { name: 'Search diagnostics', exact: true }).click()
    const diagnostics = page.getByRole('region', { name: 'Search diagnostics' })
    await expect(diagnostics.getByText('Ready', { exact: true })).toBeVisible()
    await expect(diagnostics.getByText('Indexed notes', { exact: true }).locator('..').locator('dd')).toHaveText('1')
    await expect(diagnostics.getByText('Last query latency').locator('..').locator('dd')).toContainText('ms')
    await page.screenshot({ path: testInfo.outputPath('search-diagnostics-desktop-dark.png') })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    await diagnostics.getByRole('button', { name: 'Refresh' }).click()
    await expect(diagnostics.getByRole('button', { name: 'Refresh' })).toBeEnabled()
    await expect(diagnostics.getByText('Pending index changes').locator('..').locator('dd')).toHaveText('0')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: testInfo.outputPath('search-diagnostics-mobile-light.png') })
  })
})

test('the collapsed rail opens the notebook tree and notes can move between groups', async ({ page }) => {
  await register(page, 'directory')
  const notebook = crypto.randomUUID()
  const subfolder = crypto.randomUUID()
  const headers = { 'X-Noted-Request': '1' }
  for (const [id, name, parentId] of [[notebook, 'Systems', ''], [subfolder, 'Runbooks', notebook]]) {
    const response = await page.request.put('/api/v1/folders/' + id, { headers, data: { base: 0, data: { name, parentId } } })
    expect(response.ok()).toBeTruthy()
  }
  await writeNote(page, 'Recovery procedure', 'Record each restore rehearsal.')
  await page.getByRole('button', { name: 'Collapse navigation', exact: true }).click()
  const rail = page.locator('.workspace-sidebar')
  await expect(rail.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  expect((await rail.boundingBox())!.width).toBeLessThan(65)
  await rail.getByRole('button', { name: 'Browse notebooks' }).click()
  const browser = page.locator('.explorer-items')
  await expect(browser).toHaveClass(/is-directory/)
  await expect(browser.getByRole('button', { name: 'Collapse folder Systems' })).toBeVisible()
  await browser.getByRole('button', { name: 'Collapse folder Systems' }).click()
  await expect(browser.getByRole('button', { name: 'Runbooks', exact: true })).toHaveCount(0)
  await browser.getByRole('button', { name: 'Expand folder Systems' }).click()
  const folder = browser.getByRole('button', { name: 'Runbooks', exact: true })
  await browser.getByRole('button', { name: /Recovery procedure/ }).dragTo(folder)
  await expect(page.locator('.sidebar-footer .sync-indicator')).toHaveText('Synced')
  await folder.click()
  await expect(page.getByRole('region', { name: 'Runbooks', exact: true }).getByRole('button', { name: /Recovery procedure/ })).toBeVisible()
})

test('public links respect visibility, track connected viewers, and revoke access', async ({ page, browser }) => {
  await register(page, 'sharing')
  await writeNote(page, 'Recovery plan', '## Restore sequence\n\nReview the latest backup before restoring.\n\n<script>document.body.dataset.unsafe = true</script>')
  await page.getByRole('button', { name: 'Share note', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share note' })
  await dialog.getByLabel('Shared content').selectOption('title')
  await dialog.getByRole('button', { name: 'Create public link' }).click()
  const link = await dialog.getByRole('textbox', { name: 'Public link' }).inputValue()
  const guestA = await browser.newContext()
  const guestB = await browser.newContext()
  try {
    const a = await guestA.newPage()
    const b = await guestB.newPage()
    await a.goto(link)
    await expect(a.getByRole('heading', { name: 'Recovery plan' })).toBeVisible()
    await expect(a.getByText('Only the title is shared.')).toBeVisible()
    await expect(a.getByRole('navigation', { name: 'Workspace navigation' })).toHaveCount(0)
    await expect(a.getByText('1 viewing now')).toBeVisible()
    await b.goto(link)
    await expect(b.getByText('2 viewing now')).toBeVisible()
    await expect(a.getByText('2 viewing now')).toBeVisible()
    const stats = dialog.getByRole('region', { name: 'Share analytics' })
    await expect(stats.getByRole('definition').first()).toHaveText('2')
    await guestB.close()
    await expect(a.getByText('1 viewing now')).toBeVisible()
    await dialog.getByLabel('Shared content').selectOption('full')
    await dialog.getByLabel('Show last edited date').check()
    await dialog.getByRole('button', { name: 'Save visibility' }).click()
    await expect(a.getByRole('heading', { name: 'Restore sequence' })).toBeVisible()
    await expect(a.locator('.markdown script')).toHaveCount(0)
    await expect(a.locator('time')).toBeVisible()
    await dialog.getByRole('button', { name: 'Regenerate link' }).click()
    await dialog.getByRole('button', { name: 'Replace link' }).click()
    await expect(a.getByRole('heading', { name: 'This note is unavailable.' })).toBeVisible()
    await expect(dialog.getByRole('status')).toHaveText('New link created.')
    const replacement = await dialog.getByRole('textbox', { name: 'Public link' }).inputValue()
    expect(replacement).not.toEqual(link)
    await a.goto(replacement)
    await expect(a.getByRole('heading', { name: 'Recovery plan' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Turn off sharing' }).click()
    await dialog.getByRole('button', { name: 'Revoke link' }).click()
    await expect(a.getByRole('heading', { name: 'This note is unavailable.' })).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Public link' })).toHaveCount(0)
  } finally {
    await guestA.close()
    await guestB.close()
  }
})

test('Trash exposes single, selected, and empty-trash deletion with confirmation', async ({ page }) => {
  await register(page, 'trash')
  const titles = ['Keep this note', 'Delete from row', 'First selected note', 'Second selected note', 'Empty trash target']
  const ids = new Map<string, string>()
  for (const title of titles) {
    const id = crypto.randomUUID()
    ids.set(title, id)
    const response = await page.request.put('/api/v1/notes/' + id, {
      headers: { 'X-Noted-Request': '1' },
      data: { base: 0, data: { title, body: 'Trash test', folderId: '', tagIds: [], state: 'trash', favorite: false } },
    })
    expect(response.status()).toBe(201)
  }

  const trash = page.getByRole('region', { name: 'Trash', exact: true })
  const empty = trash.getByRole('button', { name: 'Empty trash', exact: true })
  await page.getByRole('button', { name: 'Trash', exact: true }).click()
  await expect(empty).toBeEnabled()
  await trash.getByRole('button', { name: /^Keep this note/ }).click()
  await page.getByRole('group', { name: 'Trashed note actions' }).getByRole('button', { name: 'Restore', exact: true }).click()

  const deleteRow = trash.getByRole('button', { name: 'Permanently delete Delete from row', exact: true })
  await deleteRow.click()
  const single = page.getByRole('dialog', { name: 'Delete note permanently?' })
  await single.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(deleteRow).toBeVisible()
  await deleteRow.click()
  await single.getByRole('button', { name: 'Delete', exact: true }).click()

  await trash.getByRole('button', { name: 'Select multiple notes', exact: true }).click()
  for (const title of ['First selected note', 'Second selected note']) await trash.getByRole('checkbox', { name: 'Select ' + title, exact: true }).check()
  await trash.getByRole('button', { name: 'Delete permanently', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete selected notes permanently?' }).getByRole('button', { name: 'Delete notes', exact: true }).click()
  await expect(trash.getByRole('button', { name: /^First selected note/ })).toHaveCount(0)
  await expect(trash.getByRole('button', { name: /^Second selected note/ })).toHaveCount(0)

  await empty.click()
  await page.getByRole('dialog', { name: 'Empty trash?' }).getByRole('button', { name: 'Empty trash', exact: true }).click()
  await expect(trash.getByText('Trash is empty')).toBeVisible()
  await expect(empty).toBeDisabled()
  await expect(page.locator('.sidebar-footer .sync-indicator')).toHaveText('Synced')
  for (const title of titles.slice(1)) {
    const id = ids.get(title)
    expect((await page.request.get('/api/v1/notes/' + id)).status()).toBe(404)
    expect((await page.request.get('/api/v1/notes/' + id + '/revisions')).status()).toBe(404)
  }
  expect((await page.request.get('/api/v1/notes/' + ids.get(titles[0]))).status()).toBe(200)
})

test('technical Markdown renders semantic tables, fences, clipboard, and safe links', async ({ page, browser }) => {
  test.setTimeout(75_000)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.emulateMedia({ colorScheme: 'dark' })
  await register(page, 'technicalmarkdown')
  const body = [
    '## System recovery', '',
    '[Jump to recovery](#system-recovery)', '',
    '| Stage | Verification | Time |',
    '| :--- | :---: | ---: |',
    '| **Restore** | `db\\|wal` | 18 ms |',
    '| [Verify](https://example.test) | | 32 ms |', '',
    '- [ ] Verify snapshot', '',
    '~~~go', 'package main', '', 'func main() {', '    println("ready")', '}', '~~~', '',
    '```dockerfile', 'FROM scratch', 'COPY binary /noted', '```', '',
    '```unknown-grammar', '  keep  whitespace', '```', '',
    'Recovery is verified.[^recovery]', '', '[^recovery]: Check WAL integrity.', '',
    '[Run script](javascript:alert\u00281\u0029)', '',
    '<script>document.body.dataset.markdownExecuted = "yes"</script>',
  ].join('\n')
  await writeNote(page, 'Recovery runbook', body)
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  const reading = page.locator('.reading-pane')
  const table = reading.getByRole('table')
  await expect(table.getByRole('columnheader').nth(1)).toHaveCSS('text-align', 'center')
  await expect(table.getByRole('columnheader').nth(2)).toHaveCSS('text-align', 'right')
  await expect(table.getByRole('cell', { name: 'db|wal', exact: true })).toBeVisible()
  await expect(table.getByRole('row').nth(2).getByRole('cell').nth(1)).toHaveText('')
  await expect(reading.getByRole('link', { name: 'Jump to recovery' })).toHaveAttribute('href', '#heading-system-recovery')
  await expect(reading.getByText('Check WAL integrity.')).toBeVisible()
  await expect(reading.getByRole('checkbox')).toBeDisabled()
  await expect(reading.getByRole('link', { name: 'Run script' })).toHaveCount(0)
  await expect(page.locator('[data-markdown-executed]')).toHaveCount(0)
  const go = reading.locator('.code-block').filter({ has: page.getByText('Go', { exact: true }) })
  await expect(go.locator('.syntax-keyword').first()).toBeVisible()
  const docker = reading.locator('.code-block').filter({ has: page.getByText('Dockerfile', { exact: true }) })
  await docker.scrollIntoViewIfNeeded()
  await expect(docker.locator('[class^=syntax-]').first()).toBeVisible()
  const unknown = reading.locator('.code-block').filter({ has: page.getByText('unknown-grammar', { exact: true }) })
  await expect(unknown.locator('code')).toHaveJSProperty('textContent', '  keep  whitespace\n')
  await go.getByRole('button', { name: 'Line numbers' }).click()
  await expect(go.locator('code')).toHaveClass('numbered-code')
  await go.getByRole('button', { name: 'Copy code' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('    println("ready")')
  await expect.poll(async () => {
    const response = await page.request.get('/api/v1/notes')
    return (await response.json()).records[0]?.data.body
  }).toBe(body)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('.theme')).toHaveAttribute('data-scheme', 'light')

  await page.getByRole('button', { name: 'Share note', exact: true }).click()
  const share = page.getByRole('dialog', { name: 'Share note' })
  await share.getByRole('button', { name: 'Create public link' }).click()
  const link = await share.getByRole('textbox', { name: 'Public link' }).inputValue()
  const guest = await browser.newContext()
  try {
    const published = await guest.newPage()
    await published.goto(link)
    await expect(published.getByRole('table')).toBeVisible()
    await expect(published.getByRole('checkbox')).toBeDisabled()
    await expect(published.locator('.code-block .syntax-keyword').first()).toBeVisible()
    await expect(published.getByRole('link', { name: 'Run script' })).toHaveCount(0)
  } finally { await guest.close() }
  await share.getByRole('button', { name: 'Close dialog' }).click()
  await test.step('Highlight every supported grammar locally', () => checkSyntaxGrammars(page))
})

test('table grid edits canonical Markdown and preserves undo across modes and reload', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await register(page, 'tableediting')
  await writeNote(page, 'Deployment matrix', '')
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const toolbox = page.getByRole('group', { name: 'Markdown formatting' })
  await toolbox.getByRole('button', { name: 'Insert table' }).click()
  const insert = page.getByRole('dialog', { name: 'Insert Markdown table' })
  await insert.getByLabel('Columns').fill('2')
  await insert.getByLabel('Body rows').fill('2')
  await insert.getByRole('button', { name: 'Insert table' }).click()
  await toolbox.getByRole('button', { name: 'Insert table' }).click()
  const grid = page.getByRole('dialog', { name: 'Edit Markdown table' })
  await grid.getByLabel('Header 1', { exact: true }).fill('Service')
  await grid.getByLabel('Header 2', { exact: true }).fill('Notes')
  await page.evaluate(() => navigator.clipboard.writeText('noted\tready | healthy\npostgres\tstandby'))
  await grid.getByRole('textbox', { name: 'Row 1, column 1', exact: true }).press('Control+v')
  await expect(grid.getByRole('textbox', { name: 'Row 1, column 2', exact: true })).toHaveValue('ready | healthy')
  await grid.getByRole('textbox', { name: 'Row 1, column 2', exact: true }).focus()
  await grid.getByLabel('Column 2 alignment').selectOption('right')
  await grid.getByRole('button', { name: 'Add column', exact: true }).click()
  await expect(grid.getByRole('textbox', { name: 'Row 1, column 3', exact: true })).toBeFocused()
  await grid.getByRole('button', { name: 'Remove column', exact: true }).click()
  await expect(grid.getByLabel('Header 3', { exact: true })).toHaveCount(0)
  await grid.getByRole('button', { name: 'Add row', exact: true }).click()
  await expect(grid.getByRole('textbox', { name: 'Row 2, column 2', exact: true })).toBeFocused()
  await grid.getByRole('button', { name: 'Remove row', exact: true }).click()
  await grid.getByRole('button', { name: 'Apply table' }).click()

  await page.getByRole('button', { name: 'Read', exact: true }).click()
  const table = page.locator('.reading-pane').getByRole('table')
  await expect(table.getByRole('cell', { name: 'ready | healthy', exact: true })).toBeVisible()
  await expect(table.getByRole('columnheader', { name: 'Notes' })).toHaveCSS('text-align', 'right')
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const source = page.getByRole('textbox', { name: 'Markdown source' })
  await source.press('Control+z')
  await expect(source).toContainText('Column 1')
  await source.press('Control+y')
  await expect(source).toContainText('ready \\| healthy')
  await expect.poll(async () => {
    const response = await page.request.get('/api/v1/notes')
    return (await response.json()).records[0]?.data.body
  }).toContain('ready \\| healthy')
  await page.reload()
  await page.getByRole('button', { name: /Deployment matrix/ }).click()
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(table.getByRole('cell', { name: 'postgres' })).toBeVisible()
})

test('live blocks reveal source and editable previews toggle tasks', async ({ page }) => {
  await register(page, 'livemarkdown')
  const body = '# Build\n\n| Build | State |\n| --- | --- |\n| Compiler | Ready |\n\n- [ ] Verify build\n\n```rust\nfn main() {}\n```\n\nEnd'
  await writeNote(page, 'Build checklist', body)
  await page.getByRole('button', { name: 'Live', exact: true }).click()
  const editing = page.getByRole('textbox', { name: 'Markdown source' })
  await editing.press('Control+End')
  await expect(page.locator('.cm-markdown-block').getByRole('table')).toBeVisible()
  await expect(page.locator('.cm-markdown-block .syntax-keyword').first()).toBeVisible()
  await page.getByRole('button', { name: 'Edit table source' }).click()
  await expect(editing).toContainText('| Build | State |')
  await editing.press('Control+End')
  await page.getByRole('checkbox', { name: 'Complete task' }).click()
  await expect(page.getByRole('checkbox', { name: 'Mark task incomplete' })).toBeChecked()
  await page.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Sync scrolling' })).toBeChecked()
  await page.getByRole('checkbox', { name: 'Sync scrolling' }).uncheck()
  await page.locator('.reading-pane').getByRole('checkbox', { name: 'Mark task incomplete' }).click()
  await expect(page.locator('.reading-pane').getByRole('checkbox', { name: 'Complete task' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await expect(editing).toContainText('- [ ] Verify build')

  await editing.press('Control+End')
  await page.getByRole('group', { name: 'Markdown formatting' }).getByRole('button', { name: 'Code block', exact: true }).click()
  const insert = page.getByRole('dialog', { name: 'Insert code block' })
  await insert.getByLabel('Language').selectOption('python')
  await insert.getByRole('button', { name: 'Insert code block', exact: true }).click()
  await expect(editing).toBeFocused()
  await page.keyboard.type('print("ok")')
  await expect(editing).toContainText('```python')
  await expect(editing).toContainText('print("ok")')

  const toolbar = page.getByRole('group', { name: 'Markdown formatting' })
  for (const [label, output] of [
    ['Bold', '**selected**'], ['Italic', '*selected*'], ['Strikethrough', '~~selected~~'],
    ['Inline code', '`selected`'], ['Insert link', '[selected](https://example.com)'],
    ['Insert image', '![selected](https://example.com)'], ['Bulleted list', '- selected'],
    ['Numbered list', '1. selected'], ['Checklist', '- [ ] selected'], ['Quote', '> selected'],
    ['Insert math', '$selected$'],
  ]) {
    await editing.fill('selected')
    await editing.press('Control+a')
    await toolbar.getByRole('button', { name: label, exact: true }).click()
    await expect(editing).toContainText(output)
  }
  await toolbar.getByRole('button', { name: 'Heading', exact: true }).click()
  const heading = page.getByRole('dialog', { name: 'Apply heading' })
  await heading.getByLabel('Heading level').selectOption('3')
  await heading.getByRole('button', { name: 'Apply heading', exact: true }).click()
  await expect(editing).toContainText('### $selected$')
  await toolbar.getByRole('button', { name: 'Horizontal rule' }).click()
  await expect(editing).toContainText('---')
  await toolbar.getByRole('button', { name: 'Mermaid diagram' }).click()
  await expect(editing).toContainText('```mermaid')
})

async function checkSyntaxGrammars(page: Page) {
  const samples = [
    ['go', 'Go', 'package main\nfunc main() {}'],
    ['js', 'JavaScript', 'const ready = true;'],
    ['ts', 'TypeScript', 'const ready: boolean = true;'],
    ['python', 'Python', 'def ready():\n    return True'],
    ['rust', 'Rust', 'fn main() {}'],
    ['c', 'C', '#include <stdio.h>\nint main(void) { return 0; }'],
    ['cpp', 'C++', 'int main() { return 0; }'],
    ['java', 'Java', 'public class Ready {}'],
    ['bash', 'Bash', 'if true; then\n  echo ready\nfi'],
    ['sql', 'SQL', 'SELECT title FROM notes;'],
    ['html', 'HTML', '<main id="ready">Ready</main>'],
    ['css', 'CSS', '.ready { color: red; }'],
    ['json', 'JSON', '{"ready": true}'],
    ['yaml', 'YAML', 'ready: true'],
    ['toml', 'TOML', '[state]\nready = true'],
    ['xml', 'XML', '<state ready="true"/>'],
    ['dockerfile', 'Dockerfile', 'FROM scratch\nCOPY app /app'],
    ['markdown', 'Markdown', '# Ready\n\n**Checked**'],
  ]
  const fence = String.fromCharCode(96).repeat(3)
  const body = samples.map(([language, , code]) => fence + language + '\n' + code + '\n' + fence).join('\n\n')
  await writeNote(page, 'Local grammars', body)
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  for (const [, label, code] of samples) {
    const block = page.locator('.reading-pane .code-block').filter({ has: page.getByText(label, { exact: true }) })
    await block.scrollIntoViewIfNeeded()
    await expect(block.locator('[class^=syntax-]').first()).toBeVisible()
    await expect(block.locator('code')).toHaveJSProperty('textContent', code + '\n')
  }
}
