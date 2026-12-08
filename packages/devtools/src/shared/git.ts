/**
 * Git 面板的数据形状 —— 主进程（git 服务）与渲染进程（版本控制面板）共用。
 *
 * 只放纯数据传输类型：解析、执行、错误处理全在 `main/services/git`，渲染层不
 * 接触 git 命令行。
 */

/** 一个工作区文件在「暂存区 / 工作区」两侧的状态。 */
export interface GitFileStatus {
  /** 仓库相对路径（git 自己的 `'/'` 分隔形式）。 */
  path: string
  /** 暂存区状态字符（porcelain v2 的 X）：`M` `A` `D` `R` `C` `U` `?`；无变化为 `.`。 */
  index: string
  /** 工作区状态字符（Y）。 */
  worktree: string
  /** 未跟踪文件（porcelain `?`）。 */
  untracked?: boolean
  /** 未合并/冲突（porcelain `u`）。 */
  conflicted?: boolean
  /** 重命名或复制的原路径。 */
  origPath?: string
}

export interface GitStatus {
  /** 目录是否在某个 git 工作区内。false 时其余字段都是空值，面板显示「不是 git 仓库」。 */
  isRepo: boolean
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  /**
   * `origin` 的地址。**只读**：仓库由 MPS 服务端按 `{gitlabBase}/{group}/{appId}`
   * 规则创建和维护，客户端没有任何修改地址的入口（与微信开发者工具一致）。
   */
  remoteUrl: string | null
  files: GitFileStatus[]
}

export interface GitBranch {
  name: string
  current: boolean
}

export interface GitSubmodule {
  /** 子模块路径（相对仓库根）。 */
  path: string
  /** `.gitmodules` 里声明的名字；没有则为 path。 */
  name: string
  /** `<sha>` 已初始化，`-<sha>` 未初始化，`+<sha>` 与索引记录不一致。 */
  state: 'initialized' | 'uninitialized' | 'modified' | 'conflicted'
}

export interface GitLogEntry {
  hash: string
  /** 提交标题（第一行）。 */
  subject: string
  author: string
  /** ISO 8601 提交时间。 */
  date: string
}

/** 一条贮藏记录（`git stash list`）。 */
export interface GitStashEntry {
  /** stash@{index} 里的 index。 */
  index: number
  /** 贮藏时填的说明（`stash@{0}: On main: xxx` 的 xxx 部分）。 */
  message: string
  /** 原始 ref，如 `stash@{0}`。 */
  ref: string
}

export interface GitTag {
  name: string
  hash: string
}

/** 提交详情里的一个文件。 */
export interface GitCommitFile {
  path: string
  /** A/M/D/R 等单字符状态。 */
  status: string
  additions: number
  deletions: number
}

/** 一次提交的完整详情（历史面板右侧）。 */
export interface GitCommitDetail {
  hash: string
  shortHash: string
  subject: string
  /** 提交说明正文（不含标题）。 */
  body: string
  author: string
  authorEmail: string
  authorDate: string
  committer: string
  committerDate: string
  /** 指向这次提交的 ref（HEAD / 分支 / tag）。 */
  refs: string[]
  files: GitCommitFile[]
  additions: number
  deletions: number
}

/** 设置分区里可编辑的 git 配置项。 */
export interface GitConfig {
  userName: string
  userEmail: string
  /** `.gitignore` 全文（不存在时为空串）。 */
  ignore: string
}

export interface GitRemote {
  name: string
  url: string
}

/** 合并选项：是否强制生成合并提交。 */
export interface GitMergeOptions {
  /** true = `--no-ff`（总是生成合并提交，微信端默认）。 */
  noFf?: boolean
}

/** `git:commit` 的结果：成功时带回新提交的短 hash。 */
export interface GitCommitResult {
  commit: string
}
