/**
 * The embedded DevTools is opened for the rendered page inspector. Remote
 * mobile targets default to Elements with a screencast preview, which would
 * duplicate the real device view; keep Elements selected and turn the
 * screencast off so DOM/styles/console come straight from the device target.
 */
export const CONFIGURE_EMBEDDED_DEVTOOLS_SCRIPT = `(function(){
  var panelApplied = false;
  function matchesScreencastToggle(el) {
    if (!el || !el.getAttribute) return false;
    var label = (el.getAttribute('title') || '') + ' ' + (el.getAttribute('aria-label') || '');
    return el.tagName === 'BUTTON' && /screencast/i.test(label);
  }
  function findScreencastToggle(root) {
    if (!root) return null;
    var nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (matchesScreencastToggle(el)) return el;
      if (el.shadowRoot) {
        var nested = findScreencastToggle(el.shadowRoot);
        if (nested) return nested;
      }
    }
    return null;
  }
  function disableScreencast() {
    var button = findScreencastToggle(document);
    if (!button) return false;
    var className = typeof button.className === 'string' ? button.className : '';
    if (className.indexOf('toggled') !== -1) button.click();
    return true;
  }
  function showElements() {
    if (panelApplied) return true;
    try {
      var InspectorView = window.EUI && window.EUI.InspectorView && window.EUI.InspectorView.InspectorView;
      if (!InspectorView) return false;
      var view = InspectorView.instance();
      if (view && typeof view.showPanel === 'function') view.showPanel('elements');
      panelApplied = true;
      return true;
    } catch (error) {
      panelApplied = true;
      return true;
    }
  }
  function apply() {
    var panelDone = showElements();
    var screencastDone = disableScreencast();
    return panelDone && screencastDone;
  }
  if (apply()) return;
  var attempts = 0;
  var timer = setInterval(function() {
    if (apply() || ++attempts > 100) clearInterval(timer);
  }, 100);
})()`
