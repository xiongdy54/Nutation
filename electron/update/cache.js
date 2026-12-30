"use strict";
// D469：与 electron-updater 缓存目录的交接。校验过的安装包放进 pending/ 并写 update-info.json，
// 库的 downloadUpdate() 会把它当作「之前已下载」：重新算哈希、发 update-downloaded，随后照常安装。
const fs = require("fs");
const path = require("path");
const { hashFile } = require("./downloader");
const { UpdateNetworkError } = require("./network");

const fsp = fs.promises;
const RENAME_ATTEMPTS = 20;
const RENAME_DELAY_MS = 500;

class UpdateCache {
  constructor(options) {
    this.autoUpdater = options.autoUpdater;
    this.platform = options.platform || process.platform;
    this.appImage = options.appImage || process.env.APPIMAGE || null;
  }

  async locate() {
    const helper = await this.autoUpdater.getOrCreateDownloadHelper();
    return {
      cacheDir: helper.cacheDir,
      pendingDir: helper.cacheDirForPendingUpdate,
      oldFile: this.platform === "win32"
        ? path.join(helper.cacheDir, "installer.exe")
        : this.platform === "linux" ? this.appImage : null
    };
  }

  /** 之前已下载并校验过、尚未安装的同一文件 */
  async hasReady(file, signal) {
    const { pendingDir } = await this.locate();
    try {
      const saved = JSON.parse(await fsp.readFile(path.join(pendingDir, "update-info.json"), "utf8"));
      if (saved.fileName !== file.url || saved.sha512 !== file.sha512) return false;
      return (await hashFile(path.join(pendingDir, file.url), signal)) === file.sha512;
    } catch (error) {
      if (error instanceof UpdateNetworkError) throw error;
      return false;
    }
  }

  async adopt(partFile, file) {
    const { pendingDir } = await this.locate();
    await fsp.rm(pendingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fsp.mkdir(pendingDir, { recursive: true });
    const target = path.join(pendingDir, file.url);
    await this.move(partFile, target);
    await fsp.rm(`${partFile}.json`, { force: true });
    if (this.platform === "linux") await fsp.chmod(target, 0o755);
    if (this.platform === "win32" && typeof this.autoUpdater.verifySignature === "function") {
      const failure = await this.autoUpdater.verifySignature(target);
      if (failure != null) {
        await fsp.rm(target, { force: true });
        throw new UpdateNetworkError("invalid-signature");
      }
    }
    await fsp.writeFile(path.join(pendingDir, "update-info.json"), JSON.stringify({
      fileName: file.url,
      sha512: file.sha512,
      isAdminRightsRequired: file.isAdminRightsRequired === true
    }));
  }

  /** 库会记住本次运行里上一次交接的文件；清掉它才会重新从磁盘核对。 */
  forgetPrevious() {
    this.autoUpdater.downloadedUpdateHelper = null;
  }

  /** 杀毒软件扫描新文件时会短暂占用，稍后重试即可。 */
  async move(from, to) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await fsp.rename(from, to);
        return;
      } catch (error) {
        if (!["EBUSY", "EPERM", "EACCES"].includes(error.code) || attempt >= RENAME_ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS));
      }
    }
  }
}

module.exports = { UpdateCache };
