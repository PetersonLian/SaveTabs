// MV3 service worker：没有 window / document，空闲时会被回收（内存变量会丢失）

const SAVETABS_URL = chrome.runtime.getURL("savetabs.html");
const OPTIONS_URL = chrome.runtime.getURL("options.html");

function generate(filename, tabs)
{
  var href = '';
  tabs.forEach(tab => {
      href += `    <a href="${tab.url}">${tab.title}</a><br/>\n`;
  });

  var data = `<!DOCTYPE>
<html>
<head>
    <meta http-equiv="Content-Type" content="text/html;charset=UTF-8" />
    <title>SaveTabs - Window & Tab Manager</title>
</head>
<body>
${href}
    <script>
        var res = new Object();
        document.querySelectorAll('a').forEach(function(el){
            var res2 = window.open(el.getAttribute('href'));
            if(res2 == null) {
                res = null;
            }
        })
        if(res != null) {
            window.close()
        };
    </script>
</body>
</html>`;

  download(filename, data);
}

function download(filename, data)
{
  // service worker 中没有 URL.createObjectURL，改用 data URL
  chrome.downloads.download({
      url: 'data:text/html;charset=utf-8,' + encodeURIComponent(data),
      filename: filename,
      //saveAs: false,
  });
}

// 让扩展页面自行关闭（service worker 无法使用 chrome.extension.getViews）
// scope: 'popup' 关闭工具栏弹出页；'window' 关闭以独立窗口打开的 savetabs.html
function closeExtensionView(scope) {
  chrome.runtime.sendMessage({ type: 'close_extension_view', scope }, () => {
    // 没有页面接收时会报错，忽略
    chrome.runtime.lastError;
  });
}

function getTargetTabId(tabId) {
  if(tabId != null) return Promise.resolve(tabId);
  return new Promise(resolve => {
    chrome.tabs.query({active: true, lastFocusedWindow: true}, tabs => {
      resolve(tabs && tabs[0] ? tabs[0].id : null);
    });
  });
}

function openSaveTabsWindow(config) {
  chrome.windows.getLastFocused((w) => {
    let currentThemeConfig = config.theme_inject.config;
    let width =  currentThemeConfig.width
                +currentThemeConfig.border_width*2
                +currentThemeConfig.padding_width*2;
    let height = currentThemeConfig.item_height*currentThemeConfig.item_show_count
                +(currentThemeConfig.toolbar_height+10*2)
                +currentThemeConfig.padding_width*2
                +currentThemeConfig.border_width*2+10;

    if(currentThemeConfig.statusbar_show == true) height += 30; // 底部状态栏

    let offset = config.adjust_window_top; // 51

    // 使用百分比
    if(currentThemeConfig.width_fill == true) {
      width =  w.width*currentThemeConfig.width_percentage/100;
    }
    if(currentThemeConfig.height_fill == true) {
      height = (w.height-offset-28)*currentThemeConfig.height_percentage/100;
    }

    height += config.adjust_window_height; // 28
    width += config.adjust_window_width;

    // 水平位置
    let left;
    if(currentThemeConfig.position_horizontal_align == 'center') left = w.left+(w.width-width)/2+currentThemeConfig.position_horizontal_distance;
    else if(currentThemeConfig.position_horizontal_align == 'left') left = w.left+currentThemeConfig.position_horizontal_distance;
    else if(currentThemeConfig.position_horizontal_align == 'right') left = w.left+w.width-width-currentThemeConfig.position_horizontal_distance;
    else left = w.left+(w.width-width)/2; // 不应该出现这种情况

    // 垂直位置
    let top;
    if(currentThemeConfig.position_vertical_align == 'center') top = w.top+(w.height-offset-height)/2+offset+currentThemeConfig.position_vertical_distance;
    else if(currentThemeConfig.position_vertical_align == 'top') top = w.top+currentThemeConfig.position_vertical_distance+offset;
    else if(currentThemeConfig.position_vertical_align == 'bottom') top = w.top+w.height-height-currentThemeConfig.position_vertical_distance;
    else top = w.top+(w.height-height)/2; // 不应该出现这种情况

    // service worker 中没有 window.open，改用 chrome.windows.create（参数必须是整数）
    chrome.windows.create({
      url: SAVETABS_URL,
      type: 'popup',
      width: Math.round(width),
      height: Math.round(height),
      left: Math.round(left),
      top: Math.round(top),
      focused: true,
    });
  })
}

// 新建窗口，如果窗口存在，则关闭窗口
function executeScript({tabId=null, onlyInjection=false, callback=undefined} = {}) {
  getTargetTabId(tabId).then(targetTabId => {
    if(targetTabId == null) throw new Error('no tab');
    return chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      files: ["js/injected_script.js"],
    });
  }).then(() => {
    callback != undefined && callback();
  }).catch(() => {
    // 无法注入的页面（chrome:// 等），改为独立窗口打开
    if(onlyInjection) return;

    chrome.storage.local.get({'config': {}}, items => {
      if(items.config.theme_inject == undefined) {
        chrome.tabs.create({ url: OPTIONS_URL });
        return;
      }
      openSaveTabsWindow(items.config);
    })
  })
}

chrome.storage.local.get({'config': {}}, items => {
  if(items.config.popup == false) {
    chrome.action.setPopup({ popup: '' });
  }
})

// service worker 会被回收，标签/窗口的激活顺序保存到 storage.session 中
let activeTabs = new Set();
let activeWindows = new Map();

const stateReady = new Promise(resolve => {
  chrome.storage.session.get({'activeState': null}, items => {
    let state = items.activeState;
    if(state) {
      activeTabs = new Set(state.tabs);
      activeWindows = new Map(state.windows);
    }
    resolve();
  })
});

function saveState() {
  chrome.storage.session.set({'activeState': {
    tabs: [...activeTabs],
    windows: [...activeWindows],
  }});
}

// 事件监听必须同步注册；处理时等待状态恢复后再修改
function withState(fn) {
  return (...args) => {
    stateReady.then(() => {
      fn(...args);
      saveState();
    });
  };
}

chrome.tabs.onCreated.addListener(withState((tab)=>{
  activeTabs.add(tab.id);
  activeWindows.set(tab.windowId, tab.id);
}))
chrome.tabs.onActivated.addListener(withState(({tabId, windowId})=>{
  let currentWindowId = Array.from(activeWindows.keys()).pop();
  let activeTabId = activeWindows.get(windowId);

  activeWindows.set(windowId, tabId);

  if(activeTabId != undefined
    && currentWindowId != undefined
    && currentWindowId != windowId) return;

  activeTabs.delete(tabId);
  activeTabs.add(tabId);
}))
chrome.tabs.onRemoved.addListener(withState((tabId)=>{
  activeTabs.delete(tabId);
}))
chrome.tabs.onMoved.addListener(withState((tabId) => {
  activeTabs.delete(tabId);
  activeTabs.add(tabId);
}))
chrome.tabs.onDetached.addListener(withState((tabId) => {
  activeTabs.delete(tabId);
  activeTabs.add(tabId);
}))
chrome.windows.onFocusChanged.addListener(withState((windowId)=>{
  let tabId = activeWindows.get(windowId);
  if(tabId != undefined) {
    activeTabs.delete(tabId);
    activeTabs.add(tabId);
  }
  if(windowId != -1) {
    activeWindows.delete(windowId);
    activeWindows.set(windowId, tabId);
  }
}))
chrome.windows.onRemoved.addListener(withState((windowId)=>{
  activeWindows.delete(windowId);
}))

// 剪贴板操作需要 DOM，放到 offscreen 文档中执行
let creatingOffscreen = null;
async function ensureOffscreen() {
  if(await chrome.offscreen.hasDocument()) return;
  if( ! creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['CLIPBOARD'],
      justification: 'Copy URLs to clipboard',
    }).finally(() => {
      creatingOffscreen = null;
    });
  }
  await creatingOffscreen;
}

function copyToClipboard(request) {
  ensureOffscreen().then(() => {
    return chrome.runtime.sendMessage({ type: 'offscreen_copy', data: request.data });
  }).then((res) => {
    if(res) {
      chrome.runtime.sendMessage({
        type: 'copySuccessfully',
        data: request.data,
        count: request.count,
      }, () => chrome.runtime.lastError);
    }
  }).catch(() => {});
}

function isSaveTabsWindow(sender) {
  return sender.frameId == 0 && sender.url && sender.url.indexOf(SAVETABS_URL) == 0;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if(request.type == 'download') {
    var filename = request.filename;
    let tabs = request.tabs;
    generate(filename, tabs);
  } else if(request.type == 'getActiveTabIds') {
    stateReady.then(() => sendResponse([...activeTabs]));
    return true; // 异步响应
  } else if(request.type == 'getActiveWindowIds') {
    stateReady.then(() => sendResponse([...activeWindows.keys()]));
    return true; // 异步响应
  } else if(request.type == 'exchangeTab') {
    let target = request.target;
    let destination = request.destination;

    if(target.windowId == destination.windowId) {
      // 当前窗口内切换
      chrome.tabs.move(destination.id, {index: target.index}, () => {
        chrome.tabs.move(target.id, {index: destination.index}, () => {
          chrome.tabs.update(destination.id, {active: true});
        });
      });
    } else {
      // 多个窗口间的切换

      // 先查询被选中的标签的窗口信息
      chrome.windows.get(destination.windowId, {populate: true}, (/*window*/) => {
        // 新增标签，防止在交换过程中因为焦点变化而导致顺序混乱

        chrome.tabs.create({windowId: target.windowId, index: target.index+1, active: false}, (tab) => {
          // 直接交换
          chrome.tabs.move(target.id, {windowId: destination.windowId, index: destination.index+1}, () => {
            chrome.tabs.move(destination.id, {windowId: target.windowId, index: target.index+1}, () => {
              // 关闭空白页面
              chrome.tabs.remove(tab.id);
            })
          })
        })
      })
    }
  } else if(request.type == 'closeExtension') {
    // 弹出菜单没有tab
    if(sender.tab == undefined) {
      closeExtensionView('popup');
      return;
    }

    // 独立窗口打开的 savetabs.html，关闭整个窗口
    if(isSaveTabsWindow(sender)) {
      closeExtensionView('window');
      return;
    }

    executeScript({tabId: sender.tab.id});
  } else if(request.type == 'inject') {
    executeScript();
  }
  else if(request.type == 'global_data_change') {
    // sendMessage 应用本身是收不到的，所以要让 background.js 来实现广播
    request.type = 'data_change';
    chrome.runtime.sendMessage(request, () => chrome.runtime.lastError);
  } else if(request.type == 'copy') {
    copyToClipboard(request);
  } else if(request.type == 'restartExtension') {
    // 弹出菜单没有tab
    // 不应该出现
    if(sender.tab == undefined) {
      return;
    }

    // 独立窗口打开的 savetabs.html，关闭整个窗口
    if(isSaveTabsWindow(sender)) {
      closeExtensionView('window');

      // 重启
      chrome.storage.local.set({'info': {
        show_theme: true,
      }}, () => {
        executeScript({tabId: sender.tab.id});
      })

      return;
    }

    executeScript({tabId: sender.tab.id, callback: () => {
      // 重启
      chrome.storage.local.set({'info': {
        show_theme: true,
      }}, () => {
        executeScript({tabId: sender.tab.id});
      })
    }});
  }
})

chrome.action.onClicked.addListener(() => {
  // 在 window.open 模式下监听不到
  executeScript();
})

chrome.commands.onCommand.addListener(command => {
  if(command.startsWith('open_workspace_')) {
    chrome.runtime.sendMessage({ type: 'isActive',}, (result) => {
      // 捕获错误，这样插件就不会显示错误
      chrome.runtime.lastError;

      let type = command.replace('open_workspace_', '');
      if(result == undefined) {
        // 插件未打开
        chrome.storage.local.set({'info': {
          active_workspace_type: type,
        }}, () => {
          executeScript();
        });
      } else if(result.isActive){
        chrome.runtime.sendMessage({ type: 'to_open_workspace', workspace: type})
      }
    })
  } else if(command.startsWith('add_')) {
    chrome.runtime.sendMessage({ type: 'isActive',}, (result) => {
      // 捕获错误，这样插件就不会显示错误
      chrome.runtime.lastError;

      let type = command.replace('add_', '');
      if(result == undefined) {
        // 插件未打开
        chrome.storage.local.set({'info': {
          active_workspace_type: type,
          add_type: type,
        }}, () => {
          executeScript();
        });
      } else if(result.isActive){
        chrome.runtime.sendMessage({ type: 'to_add', workspace: type})
      }
    })
  }
})

chrome.runtime.onInstalled.addListener(() => {
  // 这个新版本的都弹出，往后的才不弹出
  chrome.storage.local.get({'config': {}}, items => {
    if(items.config.theme_popup == undefined) {
      chrome.tabs.create({ url: OPTIONS_URL });
    }
  })
})
