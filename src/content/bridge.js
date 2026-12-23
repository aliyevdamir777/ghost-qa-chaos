window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.source !== 'GHOST_QA_MAIN') return;
  try {
    chrome.runtime.sendMessage({
      type: 'GHOST_QA_REPORT_UPDATE',
      payload: event.data.payload
    }).catch(() => {});
  } catch (_) {}
});
