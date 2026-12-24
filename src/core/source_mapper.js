/**
 * Ghost-QA v3.0 — Extended Component & CSS Layout Inspector
 * Traverses up to 120 React Fiber / Vue 3 nodes, extracts _debugSource / _debugStack,
 * and captures computed CSS diagnostics for layout overflows and overlaps.
 */

const WRAPPER_PREFIXES = [
  'Provider', 'Context', 'Consumer', 'Fragment', 'Suspense',
  'StrictMode', 'Boundary', 'Router', 'Route', 'Switch', 'ForwardRef'
];

function isUsefulComponentName(name) {
  if (!name || typeof name !== 'string' || name.length <= 2) return false;
  if (/^[a-z]$/.test(name)) return false;
  return !WRAPPER_PREFIXES.some((prefix) => name === prefix || name.endsWith('.' + prefix));
}

function extractReactDebugLocation(fiber) {
  if (!fiber) return null;
  const src = fiber._debugSource || fiber.type?._debugSource || fiber.memoizedProps?.__source;
  if (src && src.fileName) {
    const cleanFile = String(src.fileName).replace(/^.*[/\\](src[/\\].*)$/, '$1');
    return {
      fileName: cleanFile,
      lineNumber: src.lineNumber || null,
      columnNumber: src.columnNumber || null
    };
  }
  if (typeof fiber._debugStack?.stack === 'string') {
    const match = fiber._debugStack.stack.match(/\(([^()\s]+\.[tj]sx?):(\d+):(\d+)\)/);
    if (match) {
      return {
        fileName: match[1].replace(/^.*[/\\](src[/\\].*)$/, '$1'),
        lineNumber: Number(match[2]),
        columnNumber: Number(match[3])
      };
    }
  }
  return null;
}

export function inspectComponentContext(el) {
  const components = [];
  let sourceLocation = null;
  let curr = el;
  let domSteps = 0;

  while (curr && domSteps < 20 && components.length < 8) {
    const keys = Object.keys(curr);
    const reactKey = keys.find(
      (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
    );

    if (reactKey && curr[reactKey]) {
      let fiber = curr[reactKey];
      let fSteps = 0;
      while (fiber && fSteps < 120 && components.length < 8) {
        if (!sourceLocation) {
          sourceLocation = extractReactDebugLocation(fiber);
        }
        if ([0, 1, 11, 15].includes(fiber.tag) && fiber.type) {
          const rawName =
            fiber.type.displayName ||
            fiber.type.name ||
            fiber.type.render?.displayName ||
            fiber.type.render?.name ||
            '';
          if (isUsefulComponentName(rawName) && !components.includes(rawName)) {
            components.unshift(rawName);
          }
        }
        fiber = fiber.return;
        fSteps++;
      }
      if (components.length > 0) break;
    }

    if (curr.__vueParentComponent) {
      let vComp = curr.__vueParentComponent;
      let vSteps = 0;
      while (vComp && vSteps < 120 && components.length < 8) {
        const vName = vComp.type?.name || vComp.type?.__name || '';
        if (!sourceLocation && vComp.type?.__file) {
          sourceLocation = {
            fileName: String(vComp.type.__file).replace(/^.*[/\\](src[/\\].*)$/, '$1'),
            lineNumber: null,
            columnNumber: null
          };
        }
        if (isUsefulComponentName(vName) && !components.includes(vName)) {
          components.unshift(vName);
        }
        vComp = vComp.parent;
        vSteps++;
      }
      if (components.length > 0) break;
    }

    curr = curr.parentElement;
    domSteps++;
  }

  return {
    componentChain: components.length > 0 ? components.join(' > ') : '',
    primaryComponent: components.length > 0 ? components[components.length - 1] : '',
    sourceLocation
  };
}

export function captureLayoutCssSnapshot(el, partnerEl = null) {
  if (!el || el.nodeType !== 1) return null;
  const pickStyles = (node) => {
    const s = window.getComputedStyle(node);
    const r = node.getBoundingClientRect();
    return {
      tag: node.tagName.toLowerCase(),
      display: s.display,
      position: s.position,
      zIndex: s.zIndex,
      overflowX: s.overflowX,
      overflowY: s.overflowY,
      width: `${Math.round(r.width)}px`,
      scrollWidth: `${node.scrollWidth}px`,
      clientWidth: `${node.clientWidth}px`,
      flexShrink: s.flexShrink,
      whiteSpace: s.whiteSpace
    };
  };

  const snap = {
    target: pickStyles(el),
    parent: el.parentElement ? pickStyles(el.parentElement) : null
  };
  if (partnerEl && partnerEl.nodeType === 1) {
    snap.collidingElement = pickStyles(partnerEl);
  }
  return snap;
}
