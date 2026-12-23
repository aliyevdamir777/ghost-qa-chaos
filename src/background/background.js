chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('SidePanel init error:', err));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'GHOST_QA_REPORT_UPDATE' && sender.tab?.id) {
    const key = `report_${sender.tab.id}`;
    chrome.storage.session.set({ [key]: message.payload }).catch(() => {});
    chrome.runtime.sendMessage({
      type: 'GHOST_QA_LIVE_SYNC',
      tabId: sender.tab.id,
      payload: message.payload
    }).catch(() => {});
  }
  if (message?.type === 'GHOST_QA_GET_REPORT' && message.tabId) {
    const key = `report_${message.tabId}`;
    chrome.storage.session.get([key]).then((data) => {
      sendResponse({ report: data[key] || null });
    });
    return true;
  }
});
