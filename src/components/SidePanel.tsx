// 通用侧栏外壳（v49.269 / D442）：滑入滑出、正文让位、收起后卸载内容、收起态不可聚焦。
// 动效只取 --side-* Token（theme.css「侧边栏统一动效」），随皮肤变化；宿主容器需 position: relative。
// 用 class 组件是因为只有 getSnapshotBeforeUpdate 能在 DOM 变更前读到正文的旧位置。
import { Component, createRef, type CSSProperties, type ReactNode } from "react";
import type { ShiftSnapshot } from "../lib/railShift";
import { sideMotionMs } from "../lib/railShift";
import { captureSidePush, commitSidePush } from "../lib/sidePanelMotion";

interface Props {
  open: boolean;
  side: "left" | "right";
  /** CSS 宽度，百分比相对宿主容器 */
  width: string;
  children: ReactNode;
}

interface State {
  /** 收起滑出期间继续显示的内容 */
  held: ReactNode;
}

export default class SidePanel extends Component<Props, State> {
  state: State = { held: null };
  private body = createRef<HTMLDivElement>();
  private timer: number | null = null;

  static getDerivedStateFromProps(props: Props): Partial<State> | null {
    return props.open ? { held: props.children } : null;
  }

  componentDidMount(): void {
    this.syncInert();
  }

  getSnapshotBeforeUpdate(prev: Props): ShiftSnapshot | null {
    if (prev.open === this.props.open) return null;
    const width = this.body.current?.offsetWidth ?? 0;
    return captureSidePush(this.props.open ? -width : width);
  }

  componentDidUpdate(prev: Props, _state: State, snap: ShiftSnapshot | null): void {
    if (prev.open === this.props.open) return;
    const { open } = this.props;
    this.syncInert();
    commitSidePush(snap ?? [], open);
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = open
      ? null
      : window.setTimeout(() => {
          this.timer = null;
          this.setState({ held: null });
        }, sideMotionMs(false));
  }

  componentWillUnmount(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  /** 收起（含滑出期间）即退出可聚焦树 */
  private syncInert(): void {
    this.body.current?.toggleAttribute("inert", !this.props.open);
  }

  render(): ReactNode {
    const { open, side, width } = this.props;
    return (
      <div className="side-panel" data-side={side} data-open={open ? "1" : undefined} style={{ "--side-panel-w": width } as CSSProperties}>
        <div className="side-panel-body" ref={this.body}>{this.state.held}</div>
      </div>
    );
  }
}
