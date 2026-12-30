// D397：双源更新快照的渲染层纯映射——revision 裁决、事件转快照、原因码与双站进度文案。
// 不依赖 window / i18n，可独立单测；文案返回 zh-CN 自然键与参数，由组件层交给 T()。

export type UpdateSource = "github" | "store" | "dev" | "unconfigured" | "unsupported";
export type UpdateSiteStatus = "pending" | "ok" | "failed" | "older";
export type UpdateRoute = "github" | "cnb" | null;
export type UpdateStateName =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error";

export interface UpdateInfoLite {
  version?: string;
  releaseName?: string;
  releaseDate?: string;
}

export interface UpdateProgressLite {
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
}

export interface UpdateSnapshot {
  source: UpdateSource;
  enabled: boolean;
  currentVersion: string;
  state: UpdateStateName;
  info: UpdateInfoLite | null;
  progress: UpdateProgressLite | null;
  error: string | null;
  revision: number;
  sources: { github: UpdateSiteStatus; cnb: UpdateSiteStatus };
  route: UpdateRoute;
  phase: string;
  reason: string | null;
  canInstall: boolean;
}

export interface UpdateEventPayload extends UpdateSnapshot {
  type: UpdateStateName;
}

export interface UpdateText {
  key: string;
  params?: Record<string, string | number>;
}

export function snapshotFromEvent(event: UpdateEventPayload): UpdateSnapshot {
  return {
    source: event.source,
    enabled: event.enabled,
    currentVersion: event.currentVersion,
    state: event.type,
    info: event.info ?? null,
    progress: event.progress ?? null,
    error: event.error ?? null,
    revision: event.revision,
    sources: event.sources,
    route: event.route ?? null,
    phase: event.phase,
    reason: event.reason ?? null,
    canInstall: Boolean(event.canInstall)
  };
}

export function acceptUpdateSnapshot(previous: UpdateSnapshot | null | undefined, next: UpdateSnapshot | null | undefined): UpdateSnapshot | null {
  if (!next) return previous ?? null;
  if (previous && Number.isFinite(previous.revision) && Number.isFinite(next.revision) && next.revision < previous.revision) {
    return previous;
  }
  return next;
}

export function updateReasonMessage(reason: string | null | undefined): string {
  switch (reason) {
    case "all-sources-failed":
    case "network":
    case "timeout":
    case "http-404":
    case "http-429":
    case "http-5xx":
    case "stalled":
    case "bad-range":
    case "bad-length":
    case "bad-content-type":
      return "网络连接失败或更新服务暂不可用，请稍后重新检查。";
    case "source-conflict":
      return "两个来源的更新信息不一致，请稍后重新检查。";
    case "no-route":
      return "没有可用的下载线路，请重新检查。";
    case "invalid-signature":
    case "checksum":
      return "更新包安全校验失败，已停止安装。";
    case "disk-full":
      return "磁盘空间不足，无法下载更新。";
    case "permission":
    case "local-io":
      return "没有权限写入更新文件。";
    case "network-disabled":
      return "更新联网已关闭。";
    case "higher-version-pending":
      return "新版本尚未就绪，请稍后重新检查。";
    case "download-event-missing":
    case "download-event-mismatch":
    case "download-failed":
      return "更新下载未完整完成，请重新检查。";
    case "download-busy":
      return "上一个下载任务尚未结束，请稍后重新检查。";
    case "cancelled":
      return "更新已取消。";
    default:
      return "未知错误";
  }
}

/** D469：下载速度的紧凑写法；没有可信读数时返回空串 */
export function formatUpdateSpeed(bytesPerSecond: number | null | undefined): string {
  const value = Number(bytesPerSecond);
  if (!Number.isFinite(value) || value < 1024) return "";
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB/s`;
  return `${(value / 1024 / 1024).toFixed(1)} MB/s`;
}

export function updateSourceProgress(snap: UpdateSnapshot): UpdateText | null {
  const github = snap.sources.github;
  const cnb = snap.sources.cnb;
  const okSites = [github === "ok" ? "GitHub" : "", cnb === "ok" ? "CNB" : ""].filter(Boolean);
  const failedSites = [github === "failed" ? "GitHub" : "", cnb === "failed" ? "CNB" : ""].filter(Boolean);
  const pendingSites = [github === "pending" ? "GitHub" : "", cnb === "pending" ? "CNB" : ""].filter(Boolean);
  if (okSites.length === 1 && failedSites.length === 1) {
    return { key: "已通过 {ok} 检查，{failed} 暂不可用", params: { ok: okSites[0], failed: failedSites[0] } };
  }
  if (okSites.length === 1 && pendingSites.length === 1) {
    return { key: "已通过 {ok} 检查，正在等待 {pending}…", params: { ok: okSites[0], pending: pendingSites[0] } };
  }
  if (okSites.length === 1 && (github === "older" || cnb === "older")) {
    return { key: "已通过 {ok} 检查，另一来源尚未同步该版本", params: { ok: okSites[0] } };
  }
  if (snap.state === "checking") return { key: "正在同时检查 GitHub 和 CNB…" };
  return null;
}
