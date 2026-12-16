export const WXML_EXTRACT_SCRIPT = String.raw`(function(){
  try {
    var sidSeq = 0;
    window.__mpsdebugInspectMap = {};
    function pascalToKebab(name) { return name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase(); }
    function resolveTagName(inst) {
      var type = inst && inst.type;
      if (!type) return 'unknown';
      var nameId = type.name || type.__name;
      if (nameId && nameId.indexOf('/') !== -1) return nameId.charAt(0) === '/' ? nameId.slice(1) : nameId;
      if (typeof type.__tagName === 'string') return type.__tagName;
      var name = type.__name || type.name;
      if (!name) return type.__scopeId ? 'template' : 'unknown';
      if (name === 'dd-page') return 'page';
      if (name.indexOf('dd-') === 0) return name.slice(3);
      if (name.indexOf('Dd') === 0 && name.length > 2) return pascalToKebab(name.slice(2));
      if (/^[A-Z]/.test(name)) return pascalToKebab(name);
      return name;
    }
    function isSkippedProp(key, value) {
      if (typeof value === 'function' || value === undefined) return true;
      if (key === 'data' || key.indexOf('__') === 0) return true;
      if (typeof value === 'boolean' && !value) return true;
      return false;
    }
    function cleanClassAttr(value) {
      return value.split(/\s+/).filter(function(c){ return c.indexOf('dd-') !== 0; }).join(' ');
    }
    function assignProp(out, key, value) {
      if (isSkippedProp(key, value)) return;
      if (key === 'class' && typeof value === 'string') {
        var cleaned = cleanClassAttr(value);
        if (cleaned) out[key] = cleaned;
        return;
      }
      out[key] = value && typeof value === 'object' ? JSON.stringify(value) : String(value);
    }
    function extractProps(inst) {
      var out = {};
      [inst.props, inst.attrs].forEach(function(raw) {
        if (!raw) return;
        Object.keys(raw).forEach(function(k) { assignProp(out, k, raw[k]); });
      });
      return out;
    }
    function isComment(v) {
      var t = v.type;
      if (typeof t !== 'symbol') return false;
      var d = t.description;
      if (d === 'Comment' || d === 'v-cmt') return true;
      var ch = typeof v.children === 'string' ? v.children : '';
      return /^v-(if|else|else-if|for)$/.test(ch);
    }
    function getSid(inst) {
      var sub = inst && inst.subTree;
      var el = sub && sub.el;
      if (!el || !el.getAttribute) return undefined;
      var sid = el.getAttribute('data-mpsdebug-sid');
      if (!sid) {
        sid = 'mps-' + (++sidSeq);
        el.setAttribute('data-mpsdebug-sid', sid);
      }
      window.__mpsdebugInspectMap[sid] = el;
      return sid;
    }
    function wrapShadow(node) {
      if (node.tagName.indexOf('/') === -1 || !node.children || node.children.length === 0) return node;
      if (node.children[0] && node.children[0].tagName === '#shadow-root') return node;
      var wrapped = { tagName: node.tagName, attrs: node.attrs, children: [{ tagName: '#shadow-root', attrs: {}, children: node.children }] };
      if (node.sid) wrapped.sid = node.sid;
      return wrapped;
    }
    function isTransparent(inst, tagName) {
      if (tagName === 'unknown') return true;
      if (tagName.indexOf('taro_tmpl') === 0 || /^tmpl_\d+/.test(tagName)) return true;
      if (tagName === 'wrapper') {
        var p = inst.props || inst.attrs || {};
        if (typeof p.name === 'string' && p.name.indexOf('/') === 0) return true;
      }
      if (tagName === 'template') {
        var pr = inst.props || {};
        if (pr.is && /^(taro_tmpl|tmpl_\d+)/.test(pr.is)) return true;
        var t = inst.type || {};
        if (!pr.is && t.__scopeId && !t.components) return true;
      }
      return false;
    }
    function textNode(text) { return { tagName: '#text', attrs: {}, children: [], text: text }; }
    function childrenFromComponent(comp, depth) {
      var r = walkInstance(comp, depth + 1);
      if (!r) return [];
      return Array.isArray(r) ? r : [r];
    }
    function extractChildren(vnode, depth) {
      if (!vnode || depth > 50) return [];
      if (isComment(vnode)) return [];
      if (vnode.component) return childrenFromComponent(vnode.component, depth);
      if (vnode.suspense) {
        var b = vnode.suspense.activeBranch;
        return b ? extractChildren(b, depth + 1) : [];
      }
      if (typeof vnode.children === 'string' && vnode.children.trim()) return [textNode(vnode.children.trim())];
      var kids = vnode.children;
      if (!Array.isArray(kids)) return [];
      var result = [];
      kids.forEach(function(child) {
        if (!child) return;
        if (typeof child === 'string') { if (child.trim()) result.push(textNode(child.trim())); return; }
        if (child.component) { result = result.concat(childrenFromComponent(child.component, depth)); return; }
        if (typeof child.type === 'symbol') { result = result.concat(extractChildren(child, depth + 1)); return; }
        if (typeof child.type === 'string') {
          if (typeof child.children === 'string' && child.children.trim()) { result.push(textNode(child.children.trim())); return; }
          result = result.concat(extractChildren(child, depth + 1));
          return;
        }
        result = result.concat(extractChildren(child, depth + 1));
      });
      return result;
    }
    function walkInstance(inst, depth) {
      if (!inst || depth > 50) return null;
      var tagName = resolveTagName(inst);
      var children = extractChildren(inst.subTree, depth);
      if (isTransparent(inst, tagName)) return children.length > 0 ? children : null;
      var node = { tagName: tagName, attrs: extractProps(inst), children: children };
      var sid = getSid(inst);
      if (sid) node.sid = sid;
      return wrapShadow(node);
    }
    var rootVNode = document.body && document.body._vnode;
    if (!rootVNode) return JSON.stringify(null);
    var result = rootVNode.component ? walkInstance(rootVNode.component, 0) : extractChildren(rootVNode, 0);
    return JSON.stringify(result);
  } catch (e) {
    return JSON.stringify({ __mpsdebugError: String(e && e.message || e) });
  }
})()`

export function buildWxmlInspectScript(sid: string): string {
  return `(function(){try{var el=window.__mpsdebugInspectMap&&window.__mpsdebugInspectMap[${JSON.stringify(sid)}];if(!el)return JSON.stringify({ok:false,error:'element not found'});var r=el.getBoundingClientRect();var s=window.getComputedStyle(el);var computed={};for(var i=0;i<s.length;i++){var p=s[i];var v=s.getPropertyValue(p);if(v)computed[p]=v;}var overlay=document.getElementById('__mpsdebug_highlight__');if(!overlay){overlay=document.createElement('div');overlay.id='__mpsdebug_highlight__';overlay.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;border:2px solid #1a73e8;background:rgba(26,115,232,0.18);border-radius:2px;';(document.documentElement||document.body).appendChild(overlay);}overlay.style.left=r.left+'px';overlay.style.top=r.top+'px';overlay.style.width=Math.max(1,r.width)+'px';overlay.style.height=Math.max(1,r.height)+'px';overlay.style.display='block';return JSON.stringify({ok:true,rect:{x:r.x,y:r.y,width:r.width,height:r.height},style:{display:s.display,position:s.position,boxSizing:s.boxSizing,margin:s.margin,padding:s.padding,color:s.color,backgroundColor:s.backgroundColor,fontSize:s.fontSize},computed:computed,html:(el.outerHTML||'').slice(0,2000)});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`
}

export const WXML_CLEAR_INSPECT_SCRIPT = `(function(){try{var overlay=document.getElementById('__mpsdebug_highlight__');if(overlay&&overlay.parentNode)overlay.parentNode.removeChild(overlay);return JSON.stringify({ok:true});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`

export const APP_DATA_SYNC_SCRIPT = `(function(){try{var pages=typeof getCurrentPages==='function'?getCurrentPages():[];var out=[];for(var i=0;i<pages.length;i++){var p=pages[i];var data={};try{data=JSON.parse(JSON.stringify(p.data||{}));}catch(e){data={__error:String(e&&e.message||e)};}out.push({bridgeId:String(p.bridgeId||p.id||('page_'+i)),moduleId:String(p.__id__||('page_'+i)),pagePath:String(p.route||p.is||''),data:data});}return JSON.stringify({ok:true,pages:out});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`

export function buildAppDataSetDataScript(bridgeId: string, patch: Record<string, unknown>): string {
  return `(function(){try{var pages=typeof getCurrentPages==='function'?getCurrentPages():[];for(var i=0;i<pages.length;i++){var p=pages[i];if(String(p.bridgeId||p.id||'')===${JSON.stringify(bridgeId)}){p.setData(${JSON.stringify(patch)});return JSON.stringify({ok:true});}}return JSON.stringify({ok:false,error:'page not found'});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`
}

export const STORAGE_LIST_SCRIPT = `(function(){try{var info=wx.getStorageInfoSync()||{};var keys=info.keys||[];var out=[];for(var i=0;i<keys.length;i++){var k=keys[i];var v;try{v=wx.getStorageSync(k);}catch(e){}if(typeof v!=='string'){try{v=JSON.stringify(v);}catch(e){v=String(v);}}out.push({key:k,value:v==null?'':String(v)});}return JSON.stringify({ok:true,keys:out});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`

export function buildStorageSetScript(key: string, value: string): string {
  return `(function(){try{wx.setStorageSync(${JSON.stringify(key)},${JSON.stringify(value)});return JSON.stringify({ok:true});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`
}

export function buildStorageRemoveScript(key: string): string {
  return `(function(){try{wx.removeStorageSync(${JSON.stringify(key)});return JSON.stringify({ok:true});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`
}

export const STORAGE_CLEAR_SCRIPT = `(function(){try{wx.clearStorageSync();return JSON.stringify({ok:true});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})()`
