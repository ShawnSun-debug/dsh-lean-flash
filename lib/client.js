// dsh-lean-router - 客户端 UI 层（技能面板 · 右侧栏标签页）
//
// 形态（用户拍板）：右侧栏 tab，不做浮层、不往 document.body 追加第二份应用。
// 契约来源：已安装真机范例 @modusensus/dsh-mneme 的 lib/client.js 与 dsh-cost-meter。
//   1) 类型与引导挂服务 sidebarRightTabs： tabs.register({ id, kind, title, guide })
//   2) 正文与标题挂 slot： sidebar.right.pane.tab / sidebar.right.pane.tab.title，
//      spec 用 { name, key: TAB_ID, inject }（注意是 key 不是 id）
//   3) 打开： ctx.get("sidebarRight").openTab(TAB_KIND)
//
// 踩过的坑（别再犯）：
//   - 直接读 ctx.register 会抛 cannot get property "register" without inject（1.0.6）
//   - apply 早于 slots 服务就绪，ctx.get("slots") 是 undefined（1.0.7）
//   所以一律用 ctx.inject(["slots"], cb) 等服务就绪后再注册。
//   - 面板不要渲染在顶栏 slot 内（会被祖先 transform/overflow 裁成黑条，1.0.9）
//
// 加载契约：package.json 的 dsh.client.platform="web" + exports["./client"]，
// 入口形如 window.__ModuleLoader__.load({ id, factory })，factory(require) 取宿主模块。
window.__ModuleLoader__.load({
  id: "dsh-lean-router",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;

    const TAB_ID = "lean-router.skills";
    const TAB_KIND = "lean-router-skills";
    const TAB_TITLE = "技能";

    const btnStyle = {
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      height: 26,
      padding: "0 10px",
      marginLeft: 6,
      borderRadius: 6,
      border: "1px solid var(--dsh-border, rgba(128,128,128,.35))",
      background: "transparent",
      color: "inherit",
      fontSize: 12,
      lineHeight: "24px",
      cursor: "pointer",
    };

    /** 右栏标签图标：三条横线，取 currentColor 跟随宿主主题。 */
    function SkillsIcon(props) {
      const size = props && props.size ? props.size : 16;
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
        h("path", {
          d: "M3 4h10M3 8h10M3 12h6",
          stroke: "currentColor",
          strokeWidth: 1.5,
          strokeLinecap: "round",
        })
      );
    }

    /** 右栏正文（1.0.10 只做壳，验证形态）。样式全部继承宿主主题，不写死颜色。 */
    function SkillsPane() {
      return h(
        "div",
        { style: { padding: "12px 14px", fontSize: 13, lineHeight: 1.7 } },
        h("div", { style: { fontWeight: 600, marginBottom: 6 } }, "技能面板 · 骨架"),
        h(
          "div",
          { style: { opacity: 0.75 } },
          "右栏形态已接好：这是 lean-router 的右侧栏标签页，可以和其他右栏面板并存。"
        ),
        h(
          "div",
          { style: { opacity: 0.75, marginTop: 6 } },
          "下一步接入 31 个技能、开关与命中统计。"
        )
      );
    }

    /** 顶栏「技能」按钮：打开右栏标签（宿主无右栏服务时什么也不做，只告警）。 */
    function SkillsButton(props) {
      const open = props && typeof props.open === "function" ? props.open : () => {};
      return h(
        "button",
        { type: "button", style: btnStyle, title: "打开技能面板（右侧栏）", onClick: open },
        "技能"
      );
    }

    /** 打开右栏标签；返回是否打开成功。 */
    function makeOpener(ctx) {
      return () => {
        try {
          const sidebar = typeof ctx.get === "function" ? ctx.get("sidebarRight") : undefined;
          if (sidebar && typeof sidebar.openTab === "function") {
            sidebar.openTab(TAB_KIND);
            return true;
          }
          console.warn("[lean-router] sidebarRight.openTab 不可用，右栏无法打开");
        } catch (err) {
          console.warn("[lean-router] sidebarRight.openTab failed", err);
        }
        return false;
      };
    }

    function apply(ctx) {
      const disposers = [];

      const registerSlots = (scope) => {
        const slots = scope && typeof scope.get === "function" ? scope.get("slots") : undefined;
        if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function") {
          return false;
        }

        // 1) 右栏 tab 的类型与引导入口。类型挂在宿主服务上、插件重挂时仍留着，
        //    所以必须先查重，否则宿主会抛 tab type id already registered。
        try {
          const tabs = typeof scope.get === "function" ? scope.get("sidebarRightTabs") : undefined;
          if (tabs && typeof tabs.register === "function") {
            const already = typeof tabs.get === "function" ? tabs.get(TAB_ID) : null;
            if (!already) {
              tabs.register({
                id: TAB_ID,
                kind: TAB_KIND,
                title: () => TAB_TITLE,
                guide: [
                  {
                    id: "lean-router:skills:guide",
                    order: 60,
                    title: () => TAB_TITLE,
                    description: () => "技能清单、开关与命中统计",
                    icon: (size) => h(SkillsIcon, { size }),
                  },
                ],
              });
            }
          }
        } catch (err) {
          console.warn("[lean-router] sidebarRightTabs.register failed", err);
        }

        // 2) 顶栏入口 + 右栏正文与标题。opener 必须基于已就绪的 scope，
        //    用外层 ctx 取 sidebarRight 可能还拿不到（1.0.8 同款时机问题）。
        const open = makeOpener(scope);
        const registrations = [
          [
            "conversation.session.header.actions",
            () => ({ name: "conversation.session.header.actions", id: "lean-router.skills", order: 60, inject: () => ({ open }) }),
            SkillsButton,
          ],
          [
            "sidebar.right.pane.tab",
            () => ({
              name: "sidebar.right.pane.tab",
              key: TAB_ID,
              inject: (sessionId) => ({ sessionId }),
            }),
            SkillsPane,
          ],
          [
            "sidebar.right.pane.tab.title",
            () => ({ name: "sidebar.right.pane.tab.title", key: TAB_ID }),
            () => TAB_TITLE,
          ],
        ];

        let registered = 0;
        for (const [slot, spec, component] of registrations) {
          try {
            const dispose = slots.inject(slot, () => slots.register(spec(), component));
            if (typeof dispose === "function") disposers.push(dispose);
            registered += 1;
          } catch (err) {
            console.warn("[lean-router] register failed on", slot, err);
          }
        }
        return registered > 0;
      };

      if (typeof ctx.inject === "function") {
        try {
          const dispose = ctx.inject(["slots"], (scoped) => {
            registerSlots(scoped);
          });
          if (typeof dispose === "function") disposers.push(dispose);
        } catch (err) {
          console.warn("[lean-router] ctx.inject(['slots']) failed", err);
        }
      } else {
        registerSlots(ctx);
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
