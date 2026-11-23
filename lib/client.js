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
      zIndex: 9999,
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

    /** 技能面板（骨架；阶段 2/3 接真实数据）。 */
    function SkillsPanel(props) {
      return h(
        "div",
        { style: overlayStyle, onClick: props.onClose },
        h(
          "div",
          { style: cardStyle, onClick: (event) => event.stopPropagation() },
          h("button", { type: "button", style: closeStyle, onClick: props.onClose, title: "关闭" }, "✕"),
          h("div", { style: { fontSize: 15, fontWeight: 600, marginBottom: 8 } }, "技能面板 · 骨架"),
          h(
            "div",
            { style: { opacity: 0.75 } },
            "链路已通：这个面板由 dsh-lean-router 的客户端插件渲染。",
            h("br"),
            "阶段 2 接入 31 个技能与审计统计，阶段 3 加分组表格、开关与一键工作流。"
          )
        )
      );
    }

    /** 顶栏「技能」按钮：点开/关闭面板。 */
    function SkillsButton() {
      const [open, setOpen] = React.useState(false);
      const close = React.useCallback(() => setOpen(false), []);
      return h(
        React.Fragment,
        null,
        h(
          "button",
          {
            type: "button",
            style: btnStyle,
            title: "lean-router 技能面板",
            onClick: () => setOpen((value) => !value),
          },
          "技能"
        ),
        open ? h(SkillsPanel, { onClose: close }) : null
      );
    }

    const SLOTS = ["conversation.session.header.actions", "conversation.session.header.utilities"];

    /**
     * 注册按钮。按参考实现的优先级依次尝试，每条路径独立 try，互不阻塞。
     * 1) ctx.inject(slot, () => ctx.register(spec, C))  —— dsh-cost-meter 的真实写法
     * 2) ctx.slots.inject(slot, () => ctx.slots.register(spec, C))
     * 3) ctx.slots.register(spec, C)                    —— 原实现
     */
    function apply(ctx) {
      const disposers = [];
      const tryRegister = (slot, fn) => {
        try {
          const d = fn();
          if (typeof d === "function") disposers.push(d);
          return true;
        } catch (err) {
          try {
            console.warn("[lean-router] register failed on", slot, err);
          } catch {}
          return false;
        }
      };

      for (const slot of SLOTS) {
        const spec = { name: slot, id: "lean-router.skills", order: 60 };
        const ok =
          (typeof ctx.inject === "function" &&
            typeof ctx.register === "function" &&
            tryRegister(slot, () => ctx.inject(slot, () => ctx.register(spec, SkillsButton)))) ||
          (ctx.slots &&
            typeof ctx.slots.inject === "function" &&
            tryRegister(slot, () => ctx.slots.inject(slot, () => ctx.slots.register(spec, SkillsButton)))) ||
          (ctx.slots &&
            typeof ctx.slots.register === "function" &&
            tryRegister(slot, () => ctx.slots.register(spec, SkillsButton)));
        if (ok) break;
      }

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
