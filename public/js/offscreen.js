// 由 background.js（service worker）创建，负责执行需要 DOM 的剪贴板操作
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if(request.type != 'offscreen_copy') return;

  let input = document.createElement('textarea');
  document.body.appendChild(input);
  input.value = request.data;
  input.select();

  let res = false;
  try {
    res = document.execCommand('copy');
  } finally {
    input.remove();
  }
  sendResponse(res);
});
