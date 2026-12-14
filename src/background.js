const APP_PATH = 'app.html';

async function openEditor() {
  const url = chrome.runtime.getURL(APP_PATH);
  // Bring the editor tab forward if it is open. It is not reloaded: reloading would throw away
  // anything not yet saved and would be a surprise in the middle of writing.
  try {
    const saved = await chrome.storage.session.get('editorTabId');
    const tab = saved.editorTabId ? await chrome.tabs.get(saved.editorTabId).catch(() => null) : null;
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
  } catch (error) {
    console.warn('could not look for the open editor tab', error);
  }
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ editorTabId: tab.id }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'mdlive-open',
      title: 'Open Natt\'s Markdown Desk',
      contexts: ['action', 'page'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'mdlive-open') openEditor();
});

chrome.action.onClicked.addListener(() => {
  openEditor();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'mdlive:open-editor') {
    openEditor()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }
  return false;
});
