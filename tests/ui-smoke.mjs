import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const executablePath = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
if (!executablePath) {
  throw new Error('Chrome or Edge was not found. Set CHROME_PATH before running ui-smoke.');
}

const baseUrl = process.env.UI_BASE_URL || 'http://localhost:3000';
const shotDir = process.env.UI_SHOT_DIR || '';
if (shotDir) mkdirSync(shotDir, { recursive: true });

async function screenshot(page, name) {
  if (!shotDir) return;
  await page.screenshot({
    path: join(shotDir, `${name}.png`),
    fullPage: false,
  });
}

function localToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function gotoHarness(page, query) {
  await page.goto(`${baseUrl}/tests/visual-harness.html?${query}`, {
    waitUntil: 'domcontentloaded',
  });
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
});

try {
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    locale: 'zh-CN',
  });
  const page = await desktop.newPage();
  await gotoHarness(page, 'view=main');
  await page.locator('.page-title').filter({ hasText: '今天' }).waitFor();

  assert.equal(await page.locator('.task-row').count(), 3);
  assert.match(await page.locator('.page-subtitle').innerText(), /3/);
  await screenshot(page, 'main');

  await page.locator('.task-row').filter({ hasText: '回复产品评审意见' })
    .locator('.task-title')
    .click();
  await page.locator('.drawer').waitFor();
  await page.locator('#edit-task-title').fill('回复产品评审意见（已更新）');
  await screenshot(page, 'edit-drawer');
  await page.locator('.drawer button[type="submit"]').click();
  await page.locator('.drawer').waitFor({ state: 'detached' });
  await page.locator('.task-title').filter({ hasText: '回复产品评审意见（已更新）' }).waitFor();

  await page.locator('#task-search').fill('发布');
  assert.equal(await page.locator('.task-row').count(), 1);
  await page.locator('.search-clear').click();
  assert.equal(await page.locator('.task-row').count(), 3);

  await page.getByRole('button', { name: '添加任务' }).click();
  await page.locator('#new-task-title').fill('验证新增任务');
  await page.locator('.composer-note').fill('由 UI 冒烟测试创建');
  await page.locator('.composer input[type="datetime-local"]').fill(`${localToday()}T15:30`);
  await screenshot(page, 'composer');
  await page.locator('.composer button[type="submit"]').click();
  const addedRow = page.locator('.task-row').filter({ hasText: '验证新增任务' });
  await addedRow.waitFor();
  assert.equal(await page.evaluate(() => window.__harness.tasks.length), 6);

  await addedRow.locator('.task-check').click();
  await addedRow.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => window.__harness.tasks.find((task) => task.title === '验证新增任务').status),
    2,
  );

  const deleteRow = page.locator('.task-row').filter({ hasText: '预约年度体检' });
  await deleteRow.locator('.row-action.danger').click();
  await deleteRow.getByRole('button', { name: '确认删除' }).click();
  await deleteRow.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => window.__harness.tasks.some((task) => task.id === 'task-3')),
    false,
  );

  await page.locator('.side-button').click();
  await page.locator('.dialog').waitFor();
  await page.locator('#settings-token-input').fill('replacement-token');
  await page.locator('.dialog .auth-submit').click();
  await page.locator('.dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.__harness.token), 'replacement-token');
  await screenshot(page, 'settings-saved');
  await desktop.close();

  const mobile = await browser.newContext({
    viewport: { width: 430, height: 840 },
    locale: 'zh-CN',
  });
  const mobilePage = await mobile.newPage();
  await gotoHarness(mobilePage, 'view=main');
  await mobilePage.locator('.page-title').waitFor();
  const layout = await mobilePage.evaluate(() => {
    const host = document.querySelector('harness-dida-main');
    const shadow = host.shadowRoot;
    const actions = shadow.querySelector('.top-actions');
    const children = [...actions.children].map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        className: element.className,
        left: rect.left,
        right: rect.right,
        width: rect.width,
      };
    });
    const taskBoard = shadow.querySelector('.task-board').getBoundingClientRect();
    const sidebar = shadow.querySelector('.sidebar').getBoundingClientRect();
    return {
      innerWidth: window.innerWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      hostWidth: host.getBoundingClientRect().width,
      appScrollWidth: shadow.querySelector('.app').scrollWidth,
      actionsWidth: actions.getBoundingClientRect().width,
      children,
      taskBoardRight: taskBoard.right,
      sidebarRight: sidebar.right,
    };
  });
  assert.ok(layout.documentScrollWidth <= layout.innerWidth, JSON.stringify(layout));
  assert.ok(layout.children.every((child) => (
    child.left >= -1 && child.right <= layout.innerWidth + 1
  )), JSON.stringify(layout));
  assert.ok(layout.taskBoardRight <= layout.innerWidth + 1, JSON.stringify(layout));
  await screenshot(mobilePage, 'mobile');
  await mobile.close();

  const widgetContext = await browser.newContext({
    viewport: { width: 500, height: 330 },
    locale: 'zh-CN',
  });
  const widgetPage = await widgetContext.newPage();
  await gotoHarness(widgetPage, 'view=widget&size=2x4');
  await widgetPage.locator('.widget-task').first().waitFor();
  assert.equal(await widgetPage.locator('.widget-task').count(), 3);
  await screenshot(widgetPage, 'widget');
  await widgetPage.locator('.widget-task').first().locator('.widget-check').click();
  await widgetPage.locator('.widget-task').first().waitFor();
  await widgetPage.waitForFunction(() => window.__harness.tasks.some(
    (task) => task.id === 'task-3' && task.status === 2,
  ));
  await widgetPage.locator('.widget-brand').click();
  assert.equal(
    await widgetPage.evaluate(() => window.__harness.lastWindow.componentName),
    'ticktick-main',
  );
  await widgetContext.close();

  const compactWidget = await browser.newContext({
    viewport: { width: 260, height: 270 },
    locale: 'zh-CN',
  });
  const compactPage = await compactWidget.newPage();
  await gotoHarness(compactPage, 'view=widget&size=2x2&cell=200x200');
  await compactPage.locator('.widget-task').first().waitFor();
  const compactLayout = await compactPage.evaluate(() => {
    const host = document.querySelector('harness-dida-widget');
    const shadow = host.shadowRoot;
    const widget = shadow.querySelector('.widget').getBoundingClientRect();
    const lastTask = [...shadow.querySelectorAll('.widget-task')].at(-1).getBoundingClientRect();
    const tasksArea = shadow.querySelector('.widget-tasks');
    return {
      widgetBottom: widget.bottom,
      lastTaskBottom: lastTask.bottom,
      tasksOverflow: tasksArea.scrollHeight - tasksArea.clientHeight,
      widgetOverflow: shadow.querySelector('.widget').scrollHeight - shadow.querySelector('.widget').clientHeight,
    };
  });
  assert.ok(compactLayout.lastTaskBottom <= compactLayout.widgetBottom + 1, JSON.stringify(compactLayout));
  assert.ok(compactLayout.tasksOverflow <= 1, JSON.stringify(compactLayout));
  assert.ok(compactLayout.widgetOverflow <= 1, JSON.stringify(compactLayout));
  await screenshot(compactPage, 'widget-2x2');
  await compactWidget.close();

  const wideWidget = await browser.newContext({
    viewport: { width: 940, height: 200 },
    locale: 'zh-CN',
  });
  const widePage = await wideWidget.newPage();
  await gotoHarness(widePage, 'view=widget&size=1xfull&cell=880x150');
  await widePage.locator('.widget-task').first().waitFor();
  const wideLayout = await widePage.evaluate(() => {
    const host = document.querySelector('harness-dida-widget');
    const shadow = host.shadowRoot;
    const widget = shadow.querySelector('.widget').getBoundingClientRect();
    const tasks = shadow.querySelector('.widget-tasks');
    const columns = getComputedStyle(tasks).gridTemplateColumns.split(' ').filter(Boolean);
    const taskRects = [...shadow.querySelectorAll('.widget-task')].map((item) => item.getBoundingClientRect());
    return {
      columns: columns.length,
      widgetBottom: widget.bottom,
      taskBottom: Math.max(...taskRects.map((rect) => rect.bottom)),
    };
  });
  assert.equal(wideLayout.columns, 3);
  assert.ok(wideLayout.taskBottom <= wideLayout.widgetBottom + 1, JSON.stringify(wideLayout));
  await screenshot(widePage, 'widget-1xfull');
  await wideWidget.close();

  const configContext = await browser.newContext({
    viewport: { width: 640, height: 700 },
    locale: 'zh-CN',
  });
  const configPage = await configContext.newPage();
  await gotoHarness(configPage, 'view=config');
  await configPage.locator('.config-page').waitFor();
  await configPage.locator('.stepper button').last().click();
  await configPage.locator('#widget-view').selectOption('inbox');
  await configPage.locator('.toggle-row').click();
  await configPage.locator('.save-button').click();
  await configPage.waitForFunction(() => Boolean(window.__harness.lastWidgetSave));
  const savedConfig = await configPage.evaluate(() => window.__harness.lastWidgetSave.config);
  assert.equal(savedConfig.viewId, 'inbox');
  assert.equal(savedConfig.limit, 7);
  assert.equal(savedConfig.showProject, false);
  await screenshot(configPage, 'config');
  await configContext.close();

  const authContext = await browser.newContext({
    viewport: { width: 1000, height: 760 },
    locale: 'zh-CN',
  });
  const authPage = await authContext.newPage();
  await gotoHarness(authPage, 'view=auth&auth=1');
  await authPage.locator('.auth-title').waitFor();
  await authPage.locator('#auth-token-input').fill('fresh-token');
  await screenshot(authPage, 'auth');
  await authPage.locator('.auth-submit').click();
  await authPage.locator('.page-title').waitFor();
  assert.equal(await authPage.evaluate(() => window.__harness.token), 'fresh-token');
  await authContext.close();

  if (process.env.UI_TEST_BUNDLE === '1') {
    const bundleContext = await browser.newContext({
      viewport: { width: 1000, height: 760 },
      locale: 'zh-CN',
    });
    const bundlePage = await bundleContext.newPage();
    await bundlePage.goto(`${baseUrl}/tests/visual-harness.html?view=auth&auth=1`, {
      waitUntil: 'domcontentloaded',
    });
    await bundlePage.evaluate(async () => {
      document.getElementById('root').innerHTML = '';
      const module = await import(`/dist/main.js?smoke=${Date.now()}`);
      const microApp = module.default;
      const componentClass = microApp.components.pages['ticktick-main'].component;
      const tagName = 'bundle-smoke-main';
      if (!customElements.get(tagName)) {
        customElements.define(tagName, componentClass);
      }
      const element = document.createElement(tagName);
      element.spCtx = {
        api: {
          dataNode: {
            user: {
              getByKey: async () => '',
              setByKey: async () => {},
              delByKey: async () => {},
            },
          },
          network: { request: async () => [] },
          timer: {
            setTimeout: window.setTimeout.bind(window),
            setInterval: window.setInterval.bind(window),
            clearTimeout: window.clearTimeout.bind(window),
            clearInterval: window.clearInterval.bind(window),
          },
          window: { open: () => 'window-id' },
          widget: { save: async (value) => value },
        },
        darkMode: false,
        language: 'zh-CN',
        networkMode: 'WAN',
        staticPath: '',
        role: 2,
        widgetInfo: {},
        customParam: {},
      };
      document.getElementById('root').appendChild(element);
    });
    await bundlePage.locator('.auth-title').waitFor();
    assert.match(await bundlePage.locator('.auth-title').innerText(), /连接你的滴答清单/);
    await bundleContext.close();
  }

  console.log(`UI smoke passed with ${executablePath}`);
} finally {
  await browser.close();
  if (!shotDir) {
    console.log(`Temporary output directory: ${tmpdir()}`);
  }
}
