"use strict";

const { Provider } = require("electron-updater/out/providers/Provider");
const { SOURCE_KEYS, assetUrl, targetFileName, validateUpdateUrl } = require("./config");

function freshInfo(info) {
  return {
    ...info,
    files: info.files.map((file) => ({ ...file }))
  };
}

class DualSourceProvider extends Provider {
  constructor(options, _updater, runtimeOptions) {
    super({ ...runtimeOptions, isUseMultipleRangeRequest: false });
    this.state = options.state;
  }

  get isUseMultipleRangeRequest() {
    return false;
  }

  get fileExtraDownloadHeaders() {
    return null;
  }

  setRequestHeaders() {
    super.setRequestHeaders(null);
  }

  async getLatestVersion() {
    const candidate = this.state && this.state.candidate;
    if (!candidate || !candidate.info) throw new Error("update-candidate-missing");
    return freshInfo(candidate.info);
  }

  activeRoute() {
    const candidate = this.state && this.state.candidate;
    const route = this.state && this.state.route;
    // D469：清单检查没通过的一站也可能提供了安装包（内容由 SHA-512 把关），故不看 eligibleSources
    if (!candidate || !SOURCE_KEYS.includes(route)) throw new Error("update-route-missing");
    return route;
  }

  resolveFiles(info) {
    const candidate = this.state && this.state.candidate;
    if (!candidate || !info || info.version !== candidate.info.version) throw new Error("update-candidate-mismatch");
    const route = this.activeRoute();
    return info.files.slice(0, 1).map((file) => {
      const href = assetUrl(route, info.version, file.url);
      if (!validateUpdateUrl(href, [route])) throw new Error("update-asset-url-invalid");
      return { url: new URL(href), info: file };
    });
  }

  getBlockMapFiles(baseUrl, oldVersion, newVersion) {
    const candidate = this.state && this.state.candidate;
    const route = this.activeRoute();
    if (!candidate || !candidate.target) throw new Error("update-target-missing");
    const newHref = `${baseUrl.href}.blockmap`;
    const oldName = targetFileName(oldVersion, candidate.target);
    const oldHref = `${assetUrl(route, oldVersion, oldName)}.blockmap`;
    if (!validateUpdateUrl(newHref, [route]) || !validateUpdateUrl(oldHref, [route])) {
      throw new Error("update-blockmap-url-invalid");
    }
    return [new URL(oldHref), new URL(newHref)];
  }
}

module.exports = { DualSourceProvider, freshInfo };
