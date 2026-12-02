/** Runs before hydration in development so the element picker’s attributes do not open the Next.js error overlay. */
export const CURSOR_PICKER_SCRIPT = `
(function () {
  var cursorAttribute = /^data-cursor-/;
  var saved = [];
  var locked = true;
  var observer = new MutationObserver(function (records) {
    if (!locked) return;
    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      if (record.type === "attributes" && cursorAttribute.test(record.attributeName || "")) {
        remember(record.target);
      }
      var added = record.addedNodes;
      for (var j = 0; j < added.length; j++) scan(added[j]);
    }
  });

  function remember(el) {
    if (!el || el.nodeType !== 1 || !el.getAttributeNames) return;
    var names = el.getAttributeNames();
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (!cursorAttribute.test(name)) continue;
      saved.push({ el: el, name: name, value: el.getAttribute(name) });
      el.removeAttribute(name);
    }
  }

  function scan(node) {
    if (!node) return;
    if (node.nodeType === 1) remember(node);
    if (!node.querySelectorAll) return;
    var list = node.querySelectorAll("*");
    for (var i = 0; i < list.length; i++) remember(list[i]);
  }

  function restore() {
    if (!locked) return;
    locked = false;
    observer.disconnect();
    for (var i = 0; i < saved.length; i++) {
      var item = saved[i];
      if (item.el && item.el.isConnected && !item.el.hasAttribute(item.name)) {
        item.el.setAttribute(item.name, item.value);
      }
    }
  }

  var originalSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (locked && cursorAttribute.test(String(name))) {
      saved.push({ el: this, name: String(name), value: String(value) });
      return;
    }
    return originalSetAttribute.call(this, name, value);
  };

  window.__odRestoreCursorAttrs = restore;
  scan(document.documentElement);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  setTimeout(restore, 4000);
})();
`;
