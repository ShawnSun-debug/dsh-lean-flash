// dsh-lean-router - 客户端 UI 层（技能面板）
//
// 1.0.5 修（真机两轮验证后）：
//   1. 原实现 require("react-dom") + ReactDOM.createPortal —— 参考实现 dsh-cost-meter 只
//      require("react")，从不 require react-dom。宿主若不提供 react-dom，factory 立刻抛错，
//      整个客户端模块加载失败，按钮不出现且无任何可见症状。改为不依赖 react-dom，
//      面板用 position:fixed 直接渲染在按钮旁边。
//   2. 原实现用 ctx.slots.register(...)；cost-meter 用的是
//      ctx.inject(slotName, () => ctx.register(spec, Component))。改为优先走后者，保留回退。
//   3. apply 不再是 generator：1.0.2 曾因 apply 返回值不符合 cordis effect 契约而整条预设失效。
//
// 加载契约：package.json 的 dsh.client.platform="web" + exports["./client"]，
// 入口形如 window.__ModuleLoader__.load({ id, factory })，factory(require) 取宿主模块。
window.__ModuleLoader__.load({
  id: "dsh-lean-router",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;

    const btnStyle = {
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      height: 26,
      padding: "0 10px",
      marginLeft: 6,
      borderRadius: 6,
      border: "1px solid var(--dsh-border, rgba(128,128,128,.35))",
      background: "var(--dsh-surface, transparent)",
      color: "inherit",
      fontSize: 12,
      lineHeight: "24px",
      cursor: "pointer",
    };

    const overlayStyle = {
      position: "fixed",
      inset: 0,
      zIndex: 2147483000,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "rgba(0,0,0,.45)",
    };

    const cardStyle = {
      position: "relative",
      width: "min(920px, 92vw)",
      maxHeight: "82vh",
      overflow: "auto",
      padding: "20px 22px",
      borderRadius: 12,
      background: "var(--dsh-surface, #1b1b1f)",
      color: "var(--dsh-text, inherit)",
      boxShadow: "0 18px 60px rgba(0,0,0,.45)",
      fontSize: 13,
      lineHeight: 1.6,
    };

    const closeStyle = {
      position: "absolute",
      top: 10,
      right: 12,
      border: "none",
      background: "transparent",
      color: "inherit",
      fontSize: 18,
      lineHeight: "20px",
      cursor: "pointer",
      opacity: 0.7,
    };

    /** 把 React 风格对象转成 cssText，DOM 浮层复用同一套样式。 */
    function cssOf(style) {
      return Object.entries(style)
        .map(([key, value]) => key.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase()) + ":" + value)
        .join(";");
    }

    // 1.0.9 修（真机）：面板原来用 React 渲染在顶栏 slot 内，position:fixed 会被祖先的
    // transform / overflow 限制在那一行里，只剩一条黑条。改为挂到 document.body 的纯 DOM
    // 浮层，slot 里只留按钮。
    let panelEl = null;

    function closePanel() {
      if (panelEl) {
        panelEl.remove();
        panelEl = null;
      }
    }

    function buildPanel() {
      const overlay = document.createElement("div");
      overlay.id = "lean-router-panel";
      overlay.style.cssText = cssOf(overlayStyle);
      const card = document.createElement("div");
      card.style.cssText = cssOf(cardStyle);
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "✕";
      close.title = "关闭";
      close.style.cssText = cssOf(closeStyle);
      const title = document.createElement("div");
      title.textContent = "技能面板 · 骨架";
      title.style.cssText = "font-size:15px;font-weight:600;margin-bottom:8px";
      const body = document.createElement("div");
      body.style.cssText = "opacity:.75";
      body.innerHTML =
        "链路已通：这个面板由 dsh-lean-router 的客户端插件渲染。<br>" +
        "阶段 2 接入 31 个技能与审计统计，阶段 3 加分组表格、开关与一键工作流。";
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        closePanel();
      });
      card.addEventListener("click", (event) => event.stopPropagation());
      overlay.addEventListener("click", closePanel);
      card.appendChild(close);
      card.appendChild(title);
      card.appendChild(body);
      overlay.appendChild(card);
      return overlay;
    }

    function togglePanel() {
      if (panelEl) {
        closePanel();
        return;
      }
      if (typeof document === "undefined" || !document.body) return;
      panelEl = buildPanel();
      document.body.appendChild(panelEl);
    }

    /** 顶栏「技能」按钮：点开/关闭 body 级浮层面板。 */
    function SkillsButton() {
      return h(
        "button",
        { type: "button", style: btnStyle, title: "lean-router 技能面板", onClick: togglePanel },
        "技能"
      );
    }

    /**
     * 纯 DOM 兜底（零 React 依赖）：右上角一个固定定位的「技能」按钮。
     * 只在 slot 注册全部失败时使用，用来区分失败类型。
     */
    function domFallback() {
      if (typeof document === "undefined" || !document.body) return;
      if (document.getElementById("lean-router-dom-fallback")) return;
      const btn = document.createElement("button");
      btn.id = "lean-router-dom-fallback";
      btn.type = "button";
      btn.textContent = "技能";
      btn.title = "lean-router 兜底按钮（slot 注册失败）";
      btn.style.cssText =
        "position:fixed;top:8px;right:12px;z-index:2147483647;height:26px;padding:0 10px;" +
        "border-radius:6px;border:1px solid rgba(128,128,128,.45);background:rgba(30,30,36,.92);" +
        "color:#fff;font-size:12px;line-height:24px;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.35)";
      let panel = null;
      btn.addEventListener("click", () => {
        if (panel) {
          panel.remove();
          panel = null;
          return;
        }
        panel = document.createElement("div");
        panel.style.cssText =
          "position:fixed;top:44px;right:12px;z-index:2147483647;width:min(420px,92vw);" +
          "padding:16px 18px;border-radius:10px;background:rgba(30,30,36,.97);color:#fff;" +
          "font:13px/1.6 system-ui,sans-serif;box-shadow:0 18px 60px rgba(0,0,0,.5)";
        panel.innerHTML =
          "<div style='font-weight:600;margin-bottom:6px'>技能面板 · 兜底渲染</div>" +
          "<div style='opacity:.75'>客户端 bundle 已加载，但 slot 注册没成功。" +
          "这说明问题在 slot API，不在加载链路。</div>";
        document.body.appendChild(panel);
      });
      document.body.appendChild(btn);
    }

    // 0.2.3 真机事实（对照 dsh-cost-meter 的 lib/client.js）：
    //   const slots = ctx.get("slots")
    //   slots.inject(slotName, () => slots.register({ name, id, order }, Component))
    // `slots` / `register` 都是客户端 cordis 的服务；直接读 ctx.register / ctx.slots 会抛
    // Error: cannot get property "register" without inject。取服务的唯一安全姿势是 ctx.get(name)。
    //
    // 1.0.7 修（真机）：旧代码把 `typeof ctx.register === "function"` 写在 try 之外，属性访问
    // 直接抛错 → 整个 apply 失败 → 连 DOM 兜底都跑不到（顶栏没按钮的真因，控制台原文：
    // dsh-lean-router: failed: Error: cannot get property "register" without inject）。
    // 1.0.8 修（真机）：apply 执行得比 slots 服务注册还早。此时 ctx.get("slots") 是 undefined，
    // 旧代码直接走 DOM 兜底，而那时 document.body 还不存在 → domFallback 静默 return，
    // 于是「bundle 已加载、控制台无报错、界面上什么都没有」。
    // 正确姿势与 dsh-cost-meter 用 e.inject(["locale"], …) 一致：ctx.inject(["slots"], cb)
    // 等服务就绪后再注册，服务变化时还会重跑。
    const SLOTS = ["conversation.session.header.actions", "conversation.session.header.utilities"];

    function apply(ctx) {
      const disposers = [];
      let registered = false;

      const registerInto = (slots) => {
        for (const slot of SLOTS) {
          // inject 是 slot 的 props 工厂：cost-meter 每次 register 都带，这里给空对象即可。
          const spec = { name: slot, id: "lean-router.skills", order: 60, inject: () => ({}) };
          try {
            const dispose = slots.inject(slot, () => slots.register(spec, SkillsButton));
            if (typeof dispose === "function") disposers.push(dispose);
            registered = true;
            return true;
          } catch (err) {
            try {
              console.warn("[lean-router] register failed on", slot, err);
            } catch {}
          }
        }
        return false;
      };

      const attempt = (scope) => {
        let slots;
        try {
          slots = scope && typeof scope.get === "function" ? scope.get("slots") : undefined;
        } catch (err) {
          try {
            console.warn("[lean-router] ctx.get('slots') failed", err);
          } catch {}
        }
        if (slots === undefined || typeof slots.inject !== "function" || typeof slots.register !== "function") {
          return false;
        }
        return registerInto(slots);
      };

      if (typeof ctx.inject === "function") {
        try {
          const dispose = ctx.inject(["slots"], (scoped) => {
            attempt(scoped);
          });
          if (typeof dispose === "function") disposers.push(dispose);
        } catch (err) {
          try {
            console.warn("[lean-router] ctx.inject(['slots']) failed", err);
          } catch {}
        }
      } else {
        attempt(ctx);
      }

      // 兜底：2 秒后仍没注册上，就在右上角插一个纯 DOM 按钮。
      // 目的不是最终形态，而是让「没挂上」这件事可见，不要再静默消失。
      try {
        const timer = setTimeout(() => {
          if (registered) return;
          try {
            domFallback();
          } catch (err) {
            try {
              console.warn("[lean-router] dom fallback failed", err);
            } catch {}
          }
        }, 2000);
        if (timer && typeof timer.unref === "function") timer.unref();
        disposers.push(() => clearTimeout(timer));
      } catch {}

      return () => {
        for (const d of disposers) {
          try {
            d();
          } catch {}
        }
      };
    }

    return { apply };
  },
});
