window.__ModuleLoader__.load({
  id: 'dsh-project-run',
  factory(require) {
    const React = require('react');
    const {useState, useEffect, useRef, useCallback, useMemo} = React;
    const h = React.createElement;
    const API = '/api/dsh-project-run';

    const KIND = {frontend: '前端脚本', spring: 'Spring Boot', idea: 'IDEA 导入', command: '命令'};
    const STATUS = {idle: '未运行', running: '运行中', stopping: '停止中', stopped: '已停止', exited: '已结束', failed: '失败',
      starting: '启动中', ready: '已就绪', waiting: '等待依赖', skipped: '已跳过', unready: '未就绪 · 进程运行中'};
    const EVIDENCE = {
      'build descriptor': '构建文件的主类声明',
      source: '生产源码的可执行 main 入口',
      IDEA: 'IDEA Spring Boot 配置',
    };

    const CSS = `
.dpr-trigger{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.dpr-trigger:hover{background:var(--dsw-alias-bg-layer-2)}
.dpr-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dpr-trigger svg{width:14px;height:14px;display:block}
.dpr-backdrop{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.42);color:var(--dsw-alias-label-primary);font-family:inherit}
.dpr-dialog{width:min(1060px,100%);height:min(780px,calc(100vh - 48px));display:flex;flex-direction:column;overflow:hidden;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.32);outline:none}
.dpr-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:none}
.dpr-head-title{display:flex;align-items:baseline;gap:10px;min-width:0;flex-wrap:wrap}
.dpr-title{font-size:16px;font-weight:650;letter-spacing:.01em}
.dpr-sub{font-size:12px;color:var(--dsw-alias-label-secondary)}
.dpr-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.dpr-icon-btn{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:22px;line-height:1;cursor:pointer}
.dpr-icon-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dpr-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dpr-tabs{display:flex;gap:4px;padding:0 20px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:none}
.dpr-tab{height:38px;padding:0 12px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer}
.dpr-tab:hover{color:var(--dsw-alias-label-primary)}
.dpr-tab-active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}
.dpr-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dpr-banner{padding:8px 12px;border-radius:8px;font-size:13px;line-height:1.5;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex:none}
.dpr-banner-error{background:var(--dsw-alias-bg-layer-2);border-left:3px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dpr-banner-notice{background:var(--dsw-alias-bg-layer-2);border-left:3px solid var(--dsw-alias-state-success-primary)}
.dpr-banner-close{border:0;background:transparent;color:inherit;cursor:pointer;font-size:15px;line-height:1.2;padding:0 2px;opacity:.75}
.dpr-main{display:flex;min-height:0;flex:1}
.dpr-side{width:250px;flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.dpr-side-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 8px;flex:none}
.dpr-side-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.03em}
.dpr-config-list{overflow:auto;padding:0 8px 12px;display:flex;flex-direction:column;gap:4px;min-height:0;flex:1}
.dpr-config-item{display:flex;flex-direction:column;gap:5px;width:100%;padding:9px 10px;border:1px solid transparent;border-radius:10px;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer}
.dpr-config-item:hover{background:var(--dsw-alias-bg-layer-2)}
.dpr-config-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dpr-config-item.dpr-active{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.dpr-config-name{font-size:13px;font-weight:550;line-height:1.4;overflow-wrap:anywhere}
.dpr-config-meta{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dpr-config-warn{font-size:11px;color:var(--dsw-alias-state-warn-primary)}
.dpr-side-empty{padding:12px 6px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dpr-status{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.dpr-dot{width:6px;height:6px;border-radius:50%;display:inline-block;background:var(--dsw-alias-state-idle-primary);flex:none}
.dpr-status-running .dpr-dot,.dpr-status-ready .dpr-dot{background:var(--dsw-alias-state-success-primary)}
.dpr-status-failed .dpr-dot,.dpr-status-unready .dpr-dot{background:var(--dsw-alias-state-error-primary)}
.dpr-status-stopping .dpr-dot,.dpr-status-exited .dpr-dot,.dpr-status-starting .dpr-dot,.dpr-status-waiting .dpr-dot{background:var(--dsw-alias-state-warn-primary)}
.dpr-progress{width:100%;height:6px;accent-color:var(--dsw-alias-brand-primary)}
.dpr-member{overflow-wrap:anywhere;flex:none}
.dpr-member .dpr-check{align-items:center}
.dpr-kind{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dpr-content{flex:1;min-width:0;min-height:0;overflow:hidden;padding:18px 20px;display:flex;flex-direction:column;gap:14px}
.dpr-content-scroll{overflow:auto}
.dpr-content-body{flex:0 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;scrollbar-width:none}
.dpr-content-body::-webkit-scrollbar{display:none}
.dpr-content-body:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;border-radius:4px}
.dpr-log-dock{flex:1 1 0;min-height:min(218px,55%);overflow:auto}
.dpr-log-tools{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.dpr-log-tools .dpr-input{width:auto;min-width:0;padding:4px 6px;font-size:12px}
.dpr-log-tools input.dpr-input{flex:1 1 110px}
.dpr-detail-head{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dpr-detail-name{margin:0;font-size:16px;font-weight:650;overflow-wrap:anywhere}
.dpr-detail-sub{display:flex;align-items:center;gap:8px;margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary);flex-wrap:wrap}
.dpr-detail-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dpr-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;white-space:nowrap;cursor:pointer}
.dpr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dpr-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dpr-btn:disabled{opacity:.45;cursor:not-allowed}
.dpr-btn-small{height:26px;padding:0 8px;font-size:12px;border-radius:7px}
.dpr-btn-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff}
.dpr-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);filter:brightness(1.08)}
.dpr-btn-danger{color:var(--dsw-alias-state-error-primary)}
.dpr-btn-link{border:0;background:transparent;padding:0;height:auto;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;cursor:pointer}
.dpr-btn-link:disabled{opacity:.45;cursor:not-allowed}
.dpr-muted{color:var(--dsw-alias-label-secondary)}
.dpr-small{font-size:12px}
.dpr-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.dpr-label-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dpr-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dpr-code,.dpr-log,.dpr-env-val{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.dpr-code{display:block;margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;color:var(--dsw-alias-label-primary)}
.dpr-kv{display:grid;grid-template-columns:122px minmax(0,1fr);gap:6px 12px;font-size:13px;line-height:1.5}
.dpr-kv-key{color:var(--dsw-alias-label-secondary);font-size:12px}
.dpr-kv-val{min-width:0;overflow-wrap:anywhere;white-space:pre-wrap}
.dpr-issues{padding:9px 12px;border-left:3px solid var(--dsw-alias-state-warn-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.55}
.dpr-issues strong{display:block;margin-bottom:3px;font-size:12px}
.dpr-issues ul{margin:0;padding-left:18px}
.dpr-issues li{margin:2px 0;overflow-wrap:anywhere}
.dpr-issues.dpr-issues-error{border-left-color:var(--dsw-alias-state-error-primary)}
.dpr-notes{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.dpr-env{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);max-height:160px;overflow:auto}
.dpr-env-row{display:flex;gap:4px;min-width:0;font-size:12px;line-height:1.5}
.dpr-env-key{color:var(--dsw-alias-label-secondary);flex:none}
.dpr-env-eq{color:var(--dsw-alias-label-secondary);flex:none}
.dpr-env-val{white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.dpr-log-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dpr-log-status{font-weight:400;display:inline-flex;align-items:center;gap:6px}
.dpr-log{box-sizing:border-box;flex:1;margin:0;padding:10px 12px;min-height:130px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;outline:none}
.dpr-log:focus-visible{outline:2px solid var(--dsw-alias-brand-primary)}
.dpr-log-empty{color:var(--dsw-alias-label-secondary)}
.dpr-hl-error{color:var(--dsw-alias-state-error-primary)}
.dpr-hl-warn{color:var(--dsw-alias-state-warn-primary)}
.dpr-hl-success{color:var(--dsw-alias-state-success-primary)}
.dpr-hl-keyword{color:var(--dsw-alias-brand-primary);font-weight:550}
.dpr-hl-string{color:var(--dsw-alias-state-success-primary)}
.dpr-hl-number{color:var(--dsw-alias-state-warn-primary)}
.dpr-hl-muted{color:var(--dsw-alias-label-secondary)}
.dpr-hl-comment{color:var(--dsw-alias-label-secondary);font-style:italic}
.dpr-hl-magenta{color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-state-error-primary))}
.dpr-hl-cyan{color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-state-success-primary))}
.dpr-hl-bold{font-weight:600}
.dpr-hl-dim{opacity:.65}
.dpr-hl-italic{font-style:italic}
.dpr-hl-underline{text-decoration:underline}
.dpr-empty{padding:28px 12px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.dpr-empty strong{color:var(--dsw-alias-label-primary);font-size:14px}
.dpr-confirm{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px}
.dpr-confirm-actions{display:flex;gap:6px}
.dpr-import{display:flex;flex-direction:column;gap:12px}
.dpr-import-head h3{margin:0 0 4px;font-size:15px;font-weight:650}
.dpr-import-head p{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.dpr-warnings{padding:9px 12px;border-left:3px solid var(--dsw-alias-state-warn-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.55}
.dpr-warnings ul{margin:3px 0 0;padding-left:18px}
.dpr-candidate{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.dpr-candidate.dpr-has-issues{border-color:var(--dsw-alias-state-warn-primary)}
.dpr-candidate-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dpr-candidate-name{margin:0;font-size:13px;font-weight:600;overflow-wrap:anywhere}
.dpr-candidate-tags{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px}
.dpr-badge{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap}
.dpr-badge-saved{color:var(--dsw-alias-state-success-primary)}
.dpr-badge-warn{color:var(--dsw-alias-state-warn-primary)}
.dpr-candidate-line{font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.dpr-candidate-line code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.dpr-details{font-size:12px}
.dpr-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-weight:550;outline:none}
.dpr-details summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dpr-details-body{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.dpr-editor{display:flex;flex-direction:column;gap:12px}
.dpr-editor-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.dpr-editor-head h3{margin:0;font-size:15px;font-weight:650}
.dpr-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.dpr-input,.dpr-textarea{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5}
.dpr-input:focus,.dpr-textarea:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dpr-textarea{min-height:82px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.dpr-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer}
.dpr-check input{margin-top:2px;accent-color:var(--dsw-alias-brand-primary)}
.dpr-form-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.dpr-hint{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.dpr-toolbar{display:inline-flex;align-items:center;gap:1px;height:32px;padding:0 3px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);white-space:nowrap}
.dpr-toolbar-select{display:inline-flex;align-items:center;gap:6px;height:26px;max-width:220px;padding:0 6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.dpr-toolbar-select:hover{background:var(--dsw-alias-bg-layer-1)}
.dpr-toolbar-select:focus-visible,.dpr-toolbar-btn:focus-visible,.dpr-menu-row:focus-visible,.dpr-icon-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dpr-toolbar-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dpr-toolbar-chevron{width:12px;height:12px;flex:none;opacity:.7}
.dpr-toolbar-btn{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dpr-toolbar-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dpr-toolbar-btn:disabled{opacity:.38;cursor:not-allowed}
.dpr-toolbar-btn svg{width:16px;height:16px;display:block}
.dpr-toolbar-btn.dpr-play:not(:disabled){color:var(--dsw-alias-state-success-primary)}
.dpr-toolbar-btn.dpr-stop:not(:disabled){color:var(--dsw-alias-state-error-primary)}
.dpr-cfg-icon{width:16px;height:16px;flex:none;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-size:9px;font-weight:700;line-height:1}
.dpr-cfg-icon-frontend{color:var(--dsw-alias-brand-primary)}
.dpr-cfg-icon-spring{color:var(--dsw-alias-state-success-primary)}
.dpr-cfg-icon-idea{color:var(--dsw-alias-state-warn-primary)}
.dpr-menu-scrim{position:fixed;inset:0;z-index:9998;background:transparent}
.dpr-menu{position:fixed;z-index:9999;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;max-height:min(520px,calc(100vh - 80px));overflow:auto;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 16px 44px rgba(0,0,0,.24);color:var(--dsw-alias-label-primary);font-size:13px}
.dpr-menu-title{padding:4px 10px 6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dpr-menu-row{display:flex;align-items:center;gap:8px;min-height:32px;padding:4px 4px 4px 10px;border-radius:7px;cursor:pointer;outline:none}
.dpr-menu-row:hover{background:var(--dsw-alias-bg-layer-2)}
.dpr-menu-row-active{background:var(--dsw-alias-bg-layer-2)}
.dpr-menu-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dpr-menu-status{font-size:11px;color:var(--dsw-alias-state-success-primary);flex:none}
.dpr-menu-warn{flex:none;color:var(--dsw-alias-state-warn-primary);font-size:11px}
.dpr-menu-row-actions{display:inline-flex;align-items:center;gap:1px;flex:none}
.dpr-icon-action{width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dpr-icon-action:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dpr-icon-action:disabled{opacity:.34;cursor:not-allowed}
.dpr-icon-action svg{width:15px;height:15px;display:block}
.dpr-icon-action.dpr-icon-run:not(:disabled){color:var(--dsw-alias-state-success-primary)}
.dpr-icon-action.dpr-icon-stop:not(:disabled){color:var(--dsw-alias-state-error-primary)}
.dpr-menu-separator{height:1px;margin:5px 2px;background:var(--dsw-alias-border-l1);flex:none}
.dpr-menu-all{display:flex;flex-direction:column;gap:2px;max-height:220px;overflow:auto;padding-left:8px}
.dpr-menu-action{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.dpr-menu-action:hover{background:var(--dsw-alias-bg-layer-2)}
.dpr-menu-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dpr-menu-action[aria-expanded="false"] .dpr-toolbar-chevron{transform:rotate(-90deg)}
.dpr-menu-empty{padding:10px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.dpr-toast{position:fixed;z-index:10001;right:24px;bottom:24px;max-width:min(420px,calc(100vw - 32px));display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-overlay);box-shadow:0 12px 32px rgba(0,0,0,.22);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary)}
.dpr-toast-error{border-left:3px solid var(--dsw-alias-state-error-primary)}
.dpr-toast-notice{border-left:3px solid var(--dsw-alias-state-success-primary)}
.dpr-toast-text{min-width:0;overflow-wrap:anywhere}
.dpr-toast-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:16px;line-height:1;padding:0 2px}
@media (max-width:700px){
  .dpr-backdrop{padding:8px}
  .dpr-dialog{height:calc(100vh - 16px);width:100%;border-radius:12px}
  .dpr-head{padding:12px 14px}
  .dpr-tabs{padding:0 8px;overflow-x:auto}
  .dpr-tab{padding:0 6px;white-space:nowrap}
  .dpr-main{flex-direction:column}
  .dpr-side{width:auto;max-height:170px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l1)}
  .dpr-content{padding:14px}
  .dpr-form-grid{grid-template-columns:1fr}
  .dpr-kv{grid-template-columns:100px minmax(0,1fr)}
  .dpr-toolbar-select{max-width:140px}
}
`;

    async function rpc(sessionId, op, args) {
      let response;
      try {
        response = await fetch(API, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({sessionId, op, ...(args || {})}),
        });
      } catch (error) {
        throw new Error('无法连接到插件服务：' + (error && error.message ? error.message : '网络错误'));
      }
      let payload;
      try { payload = await response.json(); }
      catch { throw new Error('服务响应解析失败 (' + response.status + ')'); }
      if (!payload || payload.ok !== true) throw new Error((payload && payload.error) || ('请求失败 (' + response.status + ')'));
      return payload.value;
    }

    function quoteArg(value) {
      return /[\s"'\\]/.test(value) ? JSON.stringify(value) : value;
    }

    function grouped(configs, render) {
      const groups = new Map();
      for (const config of configs) {
        const name = config.group || '未分组';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(config);
      }
      return Array.from(groups, ([name, items]) => h(React.Fragment, {key: name},
        h('div', {className: 'dpr-label', style: {padding: '6px 8px', overflowWrap: 'anywhere'}}, name), items.map(render)));
    }

    function safeArg(arg) {
      return /^(?:spring-boot:run|(?:[\w.:-]+:)?bootRun|--console=plain|-f|-p|run|dev|start|serve)$/.test(arg);
    }

    function envEncode(value) {
      return String(value).replace(/\\(?=[\\nr\r\n])/g, '\\\\').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
    }

    function envDecode(value) {
      let out = '';
      for (let i = 0; i < value.length; i++) {
        if (value[i] === '\\' && i + 1 < value.length) {
          const next = value[i + 1];
          if (next === '\\') { out += '\\'; i++; continue; }
          if (next === 'n') { out += '\n'; i++; continue; }
          if (next === 'r') { out += '\r'; i++; continue; }
        }
        out += value[i];
      }
      return out;
    }

    function envToText(env) {
      return Object.entries(env || {}).map(([key, value]) => `${key}=${envEncode(value)}`).join('\n');
    }

    function parseEnvText(text) {
      const env = Object.create(null);
      for (const line of String(text || '').split('\n')) {
        if (!line.trim()) continue;
        const index = line.indexOf('=');
        if (index <= 0) throw new Error(`环境变量格式应为 KEY=VALUE：${line}`);
        const key = line.slice(0, index).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`环境变量名无效：${key}`);
        if (Object.hasOwn(env, key)) throw new Error(`环境变量 ${key} 重复，请只保留一行。`);
        env[key] = envDecode(line.slice(index + 1));
      }
      return env;
    }

    function newConfigId() {
      const uuid = typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : '';
      return uuid ? `config-${uuid}` : `config-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    function copyDraft(config) {
      const {name, group, root, cwd, kind, command, args = []} = config;
      const kept = args.filter((arg, i) => {
        const pathIndex = arg === '-f' || arg === '-p' ? i + 1 : i;
        if (['-f', '-p'].includes(args[pathIndex - 1])) {
          return ['spring', 'idea'].includes(kind) && !!args[pathIndex] && /^[\w./ -]+$/.test(args[pathIndex]);
        }
        if (['spring', 'idea'].includes(kind) && /^-Dspring-boot\.run\.main-class=[\w.$]+$/.test(arg)) return true;
        return safeArg(arg);
      });
      const executable = /\s|=|@/.test(command) ? '' : command;
      const issues = !executable || config.issues?.length || kept.length !== args.length || Object.keys(config.env || {}).length || config.readiness
        || config.envFile || config.beforeRun
        ? [(executable ? '' : '启动命令未复制。') + '副本未复制环境变量、环境文件、启动前任务、自定义参数、就绪检测和原识别信息。请补全并核对启动配置。'] : [];
      return {id: newConfigId(), name: `${name}（副本）`, group, root, cwd, kind, command: executable, args: kept, env: {}, issues};
    }

    const SECRET_SEGMENTS = new Set(['password', 'passwd', 'pwd', 'pass', 'secret', 'token', 'apikey', 'accesskey',
      'secretkey', 'privatekey', 'sessionkey', 'credential', 'credentials', 'authorization', 'cookie', 'bearer']);

    function isSecretKey(key) {
      const text = String(key).replace(/^-D/, '').replace(/^-+/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2');
      const parts = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      if (!parts.length) return false;
      if (SECRET_SEGMENTS.has(parts[parts.length - 1])) return true;
      return parts.length > 1 && SECRET_SEGMENTS.has(parts.slice(-2).join(''));
    }

    function maskUrlCredentials(text) {
      return String(text)
        .replace(/\b([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^\s/@]+)@/g, '$1•••@')
        .replace(/([?&][^=&#\s"']*(?:password|passwd|secret|token|(?:api|access|private|session)[-_.]?key|credential|authorization|cookie)[^=&#\s"']*=)([^&#\s"']*)/gi, '$1•••');
    }

    function lineTokens(line) {
      const tokens = [];
      let i = 0;
      while (i < line.length) {
        while (i < line.length && /\s/.test(line[i])) i++;
        if (i >= line.length) break;
        const start = i;
        let quote = '';
        while (i < line.length) {
          const ch = line[i];
          if (quote) {
            if (ch === '\\' && i + 1 < line.length) { i += 2; continue; }
            if (ch === quote) quote = '';
            i++;
          } else if ((ch === '"' || ch === "'") && (i === start || line[i - 1] === '=')) {
            let closing = false;
            for (let j = i + 1; j < line.length; j++) {
              if (line[j] === '\\') { j++; continue; }
              if (line[j] === ch) { closing = true; break; }
            }
            if (closing) quote = ch;
            i++;
          }
          else if (/\s/.test(ch)) break;
          else i++;
        }
        tokens.push({start, end: i, raw: line.slice(start, i)});
      }
      return tokens;
    }

    function maskLine(line) {
      const tokens = lineTokens(line);
      let out = '';
      let cursor = 0;
      for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        const quoted = /^(["'])([\s\S]*)\1$/.exec(token.raw);
        const q = quoted ? quoted[1] : '';
        const raw = quoted ? quoted[2] : token.raw;
        const emit = text => {
          out += line.slice(cursor, token.start) + text;
          cursor = token.end;
        };
        const wrapper = ['-Dspring-boot.run.arguments=', '-Dspring-boot.run.jvmArguments=', '--args=']
          .find(prefix => raw.startsWith(prefix));
        if (wrapper) {
          const after = token.end < line.length ? maskSecrets(line.slice(token.end)) : '';
          out += line.slice(cursor, token.start) + q + wrapper + maskSecrets(raw.slice(wrapper.length)) + q + after;
          cursor = line.length;
          break;
        }
        const eq = /^(-{0,2}[A-Za-z0-9_.-]+)(=)([\s\S]*)$/.exec(raw);
        if (eq) {
          if (isSecretKey(eq[1])) { emit(q + eq[1] + '=•••' + q); continue; }
          const header = /^(.*?)\s*:\s*$/.exec(eq[3]);
          if (header && isSecretKey(header[1])) {
            emit(q + eq[1] + '=' + eq[3] + q);
            const gap = line.slice(token.end);
            out += gap ? (/^\s+/.test(gap) ? ' ' : '') + '•••' : '';
            cursor = line.length;
            break;
          }
          emit(q + eq[1] + '=' + maskSecrets(eq[3]) + q);
          continue;
        }
        const colon = /^(-{0,2}[A-Za-z0-9_.-]+)(:)([\s\S]*)$/.exec(raw);
        if (colon && isSecretKey(colon[1])) {
          if (colon[3]) { emit(q + colon[1] + ':•••' + q); continue; }
          const gap = line.slice(token.end);
          out += line.slice(cursor, token.start) + q + raw + q;
          cursor = line.length;
          if (gap) out += (/^\s+/.test(gap) ? ' ' : '') + '•••';
          break;
        }
        if (/^-{1,2}[A-Za-z0-9_.-]+$/.test(raw) && isSecretKey(raw)) {
          const next = tokens[index + 1];
          if (next) {
            out += line.slice(cursor, token.start) + q + raw + q + line.slice(token.end, next.start) + '•••';
            cursor = next.end;
            index++;
            continue;
          }
        }
        if (quoted) emit(q + maskSecrets(raw) + q);
      }
      if (cursor < line.length) out += line.slice(cursor);
      return out;
    }

    function maskSecrets(text) {
      return maskUrlCredentials(String(text == null ? '' : text).split('\n').map(maskLine).join('\n'));
    }

    function maskedArg(arg) {
      const text = String(arg == null ? '' : arg);
      const wrapper = /^(-Dspring-boot\.run\.(?:arguments|jvmArguments)|--args)=([\s\S]*)$/.exec(text);
      if (wrapper) return wrapper[1] + '=' + maskSecrets(wrapper[2]);
      const eq = /^(-{0,2}[A-Za-z0-9_.-]+)(=)([\s\S]*)$/.exec(text);
      if (eq && isSecretKey(eq[1])) return eq[1] + '=•••';
      return maskSecrets(text);
    }

    function commandLine(config) {
      if (!config || !config.command) return '(尚未生成启动命令)';
      const rawArgs = config.args || [];
      const args = [];
      for (let i = 0; i < rawArgs.length; i++) {
        const arg = String(rawArgs[i] == null ? '' : rawArgs[i]);
        args.push(maskedArg(arg));
        if (/^-{1,2}[A-Za-z0-9_.-]+$/.test(arg) && isSecretKey(arg) && i + 1 < rawArgs.length) {
          args.push('•••');
          i++;
        }
      }
      return [maskSecrets(config.command), ...args].map(quoteArg).join(' ');
    }

    function unwrapQuoted(text) {
      const match = /^(['"])([\s\S]*)\1$/.exec(text);
      return match ? {quote: match[1], inner: match[2]} : {quote: '', inner: text};
    }

    function splitQuotedTokens(text) {
      const tokens = [];
      let i = 0;
      while (i < text.length) {
        while (i < text.length && /\s/.test(text[i])) i++;
        if (i >= text.length) break;
        const start = i;
        let value = '';
        let quote = '';
        while (i < text.length) {
          const ch = text[i];
          if (quote) {
            if (ch === '\\' && i + 1 < text.length) { value += text[i + 1]; i += 2; continue; }
            if (ch === quote) { quote = ''; i++; continue; }
            value += ch; i++;
          } else if (ch === '"' || ch === "'") { quote = ch; i++; }
          else if (/\s/.test(ch)) break;
          else { value += ch; i++; }
        }
        tokens.push({raw: text.slice(start, i), value});
      }
      return tokens;
    }

    function profileSources(envLines, argsLines) {
      const sources = [];
      const envPrefix = 'SPRING_PROFILES_ACTIVE=';
      for (let i = 0; i < envLines.length; i++) {
        if (!envLines[i].startsWith(envPrefix)) continue;
        sources.push({
          key: 'envText',
          value: envLines[i].slice(envPrefix.length),
          change(next) {
            const lines = envLines.slice();
            lines.splice(i, 1, ...(next ? [envPrefix + next] : []));
            return lines.join('\n');
          },
        });
      }
      const direct = ['-Dspring-boot.run.profiles=', '-Dspring.profiles.active=', '--spring.profiles.active='];
      for (let i = 0; i < argsLines.length; i++) {
        const line = argsLines[i];
        for (const prefix of direct) {
          if (!line.startsWith(prefix)) continue;
          sources.push({
            key: 'argsText',
            value: line.slice(prefix.length),
            change(next) {
              const lines = argsLines.slice();
              lines.splice(i, 1, ...(next ? [prefix + next] : []));
              return lines.join('\n');
            },
          });
          break;
        }
      }
      const wrappers = [
        ['-Dspring-boot.run.arguments=', '--spring.profiles.active='],
        ['--args=', '--spring.profiles.active='],
        ['-Dspring-boot.run.jvmArguments=', '-Dspring.profiles.active='],
      ];
      for (let i = 0; i < argsLines.length; i++) {
        const line = argsLines[i];
        for (const [prefix, tokenPrefix] of wrappers) {
          if (!line.startsWith(prefix)) continue;
          const {quote, inner} = unwrapQuoted(line.slice(prefix.length));
          const tokens = splitQuotedTokens(inner);
          const quoteValue = (rawToken, next) => {
            const match = new RegExp('^' + tokenPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(["\'])([\\s\\S]*)\\1$').exec(rawToken);
            const mark = match ? match[1] : (/[\s"']/.test(next) ? '"' : '');
            if (!mark) return tokenPrefix + next;
            return tokenPrefix + mark + next.replace(/\\/g, '\\\\').replace(new RegExp(mark, 'g'), '\\' + mark) + mark;
          };
          for (const token of tokens) {
            if (!token.value.startsWith(tokenPrefix)) continue;
            sources.push({
              key: 'argsText',
              value: token.value.slice(tokenPrefix.length),
              change(next) {
                const lines = argsLines.slice();
                const parts = [];
                for (const item of tokens) {
                  if (item !== token) parts.push(item.raw);
                  else if (next) parts.push(quoteValue(token.raw, next));
                }
                const value = parts.join(' ');
                if (value) lines[i] = prefix + (quote ? quote + value + quote : value);
                else lines.splice(i, 1);
                return lines.join('\n');
              },
            });
          }
          break;
        }
      }
      return sources;
    }

    function springFields(editor) {
      const args = editor.argsText.split('\n');
      const envLines = editor.envText ? editor.envText.split('\n') : [];
      const gradleTask = args.some(arg => /(?:^|:)bootRun$/.test(arg));
      const mavenTask = args.includes('spring-boot:run');
      if (!gradleTask && !mavenTask && !['spring', 'idea'].includes(editor.kind)) return null;
      if (gradleTask && mavenTask) return {warning: '无法唯一识别启动任务或参数格式，请使用下方原始参数编辑。'};
      const mavenParams = args.some(arg => arg.startsWith('-Dspring-boot.run.'));
      const gradleParams = args.some(arg => arg.startsWith('--args='));
      let gradle = gradleTask;
      let maven = mavenTask;
      if (!gradle && !maven) {
        if (gradleParams && mavenParams) return {warning: '无法唯一识别启动任务或参数格式，请使用下方原始参数编辑。'};
        if (gradleParams) gradle = true;
        else if (mavenParams) maven = true;
        else if (editor.metadata?.tool === 'gradle') gradle = true;
        else maven = true;
      }
      if (gradle && args.includes('--args')) return {warning: '无法唯一识别启动任务或参数格式，请使用下方原始参数编辑。'};
      const programPrefix = gradle ? '--args=' : '-Dspring-boot.run.arguments=';
      const checks = [
        ['Profile', 'envText', 'SPRING_PROFILES_ACTIVE='],
        ['JDK 目录', 'envText', 'JAVA_HOME='],
        ['程序参数', 'argsText', programPrefix],
      ];
      if (maven) checks.push(['JVM 参数', 'argsText', '-Dspring-boot.run.jvmArguments=']);
      for (const [label, key, prefix] of checks) {
        const lines = key === 'envText' ? envLines : args;
        const matches = lines.filter(line => line.startsWith(prefix));
        if (matches.length > 1 || lines.some(line => !line.startsWith(prefix) && line.split('=')[0].trim() === prefix.slice(0, -1))) {
          return {warning: `${label} 重复或格式不标准，请使用下方原始参数编辑。`};
        }
      }
      const warnings = [];
      if (gradle) warnings.push('Gradle bootRun 不支持直接传入 JVM 参数，请在构建脚本中配置。');
      const inputs = [];
      const sources = profileSources(envLines, args);
      if (sources.length > 1) {
        warnings.push('Profile 在多个位置重复或冲突，请使用下方原始参数编辑。');
        inputs.push({label: 'Profile', key: sources[0].key, value: sources[0].value, disabled: true,
          change() { return sources[0].key === 'envText' ? envLines.join('\n') : args.join('\n'); }});
      } else if (sources.length === 1) {
        const source = sources[0];
        inputs.push({label: 'Profile', key: source.key, value: source.value, change(value) { return source.change(value); }});
      } else {
        inputs.push({label: 'Profile', key: 'envText', value: '', change(value) {
          if (!value) return envLines.join('\n');
          return envLines.concat(`SPRING_PROFILES_ACTIVE=${value}`).join('\n');
        }});
      }
      const field = (label, key, prefix, lines, beforeTask) => {
        const matches = lines.filter(line => line.startsWith(prefix));
        const index = matches.length ? lines.indexOf(matches[0]) : -1;
        inputs.push({label, key, value: matches[0]?.slice(prefix.length) || '', change(value) {
          const next = lines.slice();
          let insert = index;
          if (insert < 0) {
            insert = lines.length;
            if (beforeTask) {
              const task = lines.indexOf('spring-boot:run');
              if (task >= 0) insert = task;
            }
          }
          next.splice(insert, index >= 0 ? 1 : 0, ...(value ? [prefix + value] : []));
          return next.join('\n');
        }});
      };
      field('JDK 目录', 'envText', 'JAVA_HOME=', envLines, false);
      field('程序参数', 'argsText', programPrefix, args, maven);
      if (maven) field('JVM 参数', 'argsText', '-Dspring-boot.run.jvmArguments=', args, true);
      if (editor.metadata && editor.metadata.tool == null && !gradleTask && !mavenTask && args.some(arg => arg.startsWith('-Dspring-boot.run.'))) {
        warnings.push('未识别构建工具，程序/JVM 参数按 Maven 格式填入，请核对启动任务与格式。');
      }
      return {inputs, warning: warnings.join(' ')};
    }

    function withMetadataDefaults(config) {
      const meta = config.metadata;
      if (!meta || meta.fieldsApplied || !(config.issues && config.issues.length) || !['spring', 'idea'].includes(config.kind)) {
        return {args: [...(config.args || [])], env: {...(config.env || {})}};
      }
      const args = [...(config.args || [])];
      const env = {...(config.env || {})};
      const hasArg = prefix => args.some(arg => arg.startsWith(prefix));
      const insert = value => {
        const task = args.findIndex(arg => arg === 'spring-boot:run' || /(?:^|:)bootRun$/.test(arg));
        if (task >= 0) args.splice(task, 0, value);
        else args.push(value);
      };
      const gradle = meta.tool === 'gradle' || args.some(arg => /(?:^|:)bootRun$/.test(arg));
      const programLine = meta.programArgs && !hasArg('-Dspring-boot.run.arguments=') && !hasArg('--args=')
        ? (gradle ? '--args=' : '-Dspring-boot.run.arguments=') + meta.programArgs : '';
      const jvmLine = meta.jvmOptions && !gradle && !hasArg('-Dspring-boot.run.jvmArguments=')
        ? '-Dspring-boot.run.jvmArguments=' + meta.jvmOptions : '';
      const candidates = [...args, ...(programLine ? [programLine] : []), ...(jvmLine ? [jvmLine] : [])];
      if (meta.jdk && !Object.hasOwn(env, 'JAVA_HOME')) env.JAVA_HOME = meta.jdk;
      if (meta.activeProfiles && !Object.hasOwn(env, 'SPRING_PROFILES_ACTIVE') && profileSources([], candidates).length === 0) {
        env.SPRING_PROFILES_ACTIVE = meta.activeProfiles;
      }
      if (programLine) insert(programLine);
      if (jvmLine) insert(jvmLine);
      return {args, env};
    }

    function evidenceLabel(meta) {
      const value = meta && meta.evidence;
      if (value === 'IDEA') return meta.sourceFile ? `IDEA 配置 · ${meta.sourceFile}` : 'IDEA Spring Boot 配置';
      return EVIDENCE[value] || value || '';
    }

    function previewRows(meta) {
      const rows = [];
      if (!meta) return rows;
      if (meta.tool) rows.push(['构建工具', meta.tool === 'maven' ? 'Maven' : meta.tool === 'gradle' ? 'Gradle' : meta.tool]);
      if (meta.moduleDir) rows.push(['模块目录', meta.moduleDir]);
      if (meta.moduleName) rows.push(['IDEA 模块', meta.moduleName]);
      if (meta.modulePath) rows.push(['任务路径', meta.modulePath]);
      if (meta.mainClass) rows.push(['启动类', meta.mainClass]);
      if (meta.evidence) rows.push(['识别依据', evidenceLabel(meta)]);
      if (!meta.fieldsApplied) {
        if (meta.jdkDisplay) rows.push(['JDK', meta.jdkDisplay]);
        else if (meta.jdk) rows.push(['JDK', meta.jdk]);
        if (meta.activeProfiles) rows.push(['Spring Profile', meta.activeProfiles]);
        if (meta.jvmOptions) rows.push(['JVM 参数', maskSecrets(meta.jvmOptions)]);
        if (meta.programArgs) rows.push(['程序参数', maskSecrets(meta.programArgs)]);
      }
      if (meta.beforeLaunch && meta.beforeLaunch.length) rows.push(['启动前任务', meta.beforeLaunch.join('、')]);
      if (meta.packageManager) rows.push(['包管理器', meta.packageManager]);
      if (meta.sourceFile && meta.evidence !== 'IDEA') rows.push(['来源文件', meta.sourceFile]);
      return rows;
    }

    function fmtTime(ms) {
      if (ms == null) return '';
      const d = new Date(ms);
      const pad = n => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    // ---- log highlighting (pure; exercised by test/client-highlight.test.js) ----
    const ANSI_SEQ_RE = /\x1b\[([0-9;:]*)m|\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\)|[ -/]*[0-~])/g;
    const ANSI_FG = {
      30: 'muted', 31: 'error', 32: 'success', 33: 'warn', 34: 'keyword',
      35: 'magenta', 36: 'cyan', 37: 'primary',
      90: 'muted', 91: 'error', 92: 'success', 93: 'warn', 94: 'keyword',
      95: 'magenta', 96: 'cyan', 97: 'primary',
    };
    const ANSI_FLAGS = {1: 'bold', 2: 'dim', 3: 'italic', 4: 'underline'};
    const CODE_TOKEN = /(?<![:\\/])\/\/[^\n]*|\/\*[^\n]*?\*\/|"(?:\\.|[^"\\])*"|(?<![\w])'(?:\\.|[^'\\])*'(?![\w])|`(?:\\.|[^`\\])*`|\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b|\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b[A-Za-z_$][\w$]*(?:Exception|Error|Throwable)\b|\b[A-Za-z_$][\w$]*\b/g;
    const LEVEL_ERROR = new Set(['FATAL', 'ERROR', 'SEVERE']);
    const LEVEL_WARN = new Set(['WARN', 'WARNING']);
    const LEVEL_INFO = new Set(['INFO']);
    const LEVEL_DEBUG = new Set(['DEBUG', 'TRACE']);
    const KEYWORDS = new Set(('abstract assert async await boolean break byte case catch char class const continue def default delete do else enum export extends final finally float for from function global if implements import in instanceof int interface let long native new nonlocal not null of package pass private protected public raise return short static strictfp super switch synchronized this throw throws transient try typeof undefined var void volatile while with yield true false').split(' '));

    function stripAnsi(text) {
      return text.replace(ANSI_SEQ_RE, '');
    }

    function ansi256Color(index) {
      if (!Number.isFinite(index) || index < 0 || index > 255) return null;
      if (index < 16) return null;
      if (index < 232) {
        const value = index - 16;
        const levels = [0, 95, 135, 175, 215, 255];
        return `rgb(${levels[Math.floor(value / 36)]}, ${levels[Math.floor(value / 6) % 6]}, ${levels[value % 6]})`;
      }
      const gray = 8 + (index - 232) * 10;
      return `rgb(${gray}, ${gray}, ${gray})`;
    }

    function applyAnsi(params, state) {
      const colon = params.includes(':');
      const codes = params === '' ? [0] : params.split(/[;:]/).map(Number);
      for (let i = 0; i < codes.length; i++) {
        const code = codes[i];
        if (code === 0) { for (const key of Object.keys(state)) delete state[key]; }
        else if (ANSI_FG[code]) { state.fg = ANSI_FG[code]; delete state.color; }
        else if (code === 39) { delete state.fg; delete state.color; }
        else if (ANSI_FLAGS[code]) state[ANSI_FLAGS[code]] = true;
        else if (code === 22) { delete state.bold; delete state.dim; }
        else if (code === 23) delete state.italic;
        else if (code === 24) delete state.underline;
        else if (code === 38 || code === 48 || code === 58) {
          const mode = codes[++i];
          if (mode === 5) {
            const index = codes[++i];
            if (code === 38) {
              delete state.fg;
              delete state.color;
              const color = ansi256Color(index);
              if (color) state.color = color;
              else if (index >= 0 && index < 16) {
                const basic = index < 8 ? 30 + index : 90 + index - 8;
                if (ANSI_FG[basic]) state.fg = ANSI_FG[basic];
              }
            }
          } else if (mode === 2) {
            if (colon) i += 1;
            const r = codes[++i], g = codes[++i], b = codes[++i];
            if (code === 38) {
              delete state.fg;
              delete state.color;
              if ([r, g, b].every(value => Number.isFinite(value))) {
                const clamp = value => Math.max(0, Math.min(255, value));
                state.color = `rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`;
              }
            }
          }
        }
      }
    }

    function ansiClass(state) {
      const parts = [];
      if (state.fg) parts.push('dpr-hl-' + state.fg);
      if (state.bold) parts.push('dpr-hl-bold');
      if (state.dim) parts.push('dpr-hl-dim');
      if (state.italic) parts.push('dpr-hl-italic');
      if (state.underline) parts.push('dpr-hl-underline');
      return parts.join(' ');
    }

    function appendToken(tokens, text, cls, color) {
      if (!text) return;
      const kind = cls || '';
      const previous = tokens[tokens.length - 1];
      if (previous && previous.cls === kind && (previous.color || '') === (color || '')) previous.text += text;
      else tokens.push({text, cls: kind, ...(color ? {color} : {})});
    }

    function tokenClass(token, codeLike) {
      if (token.startsWith('//') || token.startsWith('/*')) return 'dpr-hl-comment';
      if (/^["'`]/.test(token)) return 'dpr-hl-string';
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:/.test(token) || /^\d{2}:\d{2}:\d{2}/.test(token)) return 'dpr-hl-muted';
      if (/^(?:0x[0-9a-fA-F]+|\d)/.test(token)) return 'dpr-hl-number';
      if (/(?:Exception|Error|Throwable)$/.test(token)) return 'dpr-hl-error';
      if (LEVEL_ERROR.has(token)) return 'dpr-hl-error';
      if (LEVEL_WARN.has(token)) return 'dpr-hl-warn';
      if (LEVEL_INFO.has(token)) return 'dpr-hl-success';
      if (LEVEL_DEBUG.has(token)) return 'dpr-hl-muted';
      if (codeLike && KEYWORDS.has(token)) return 'dpr-hl-keyword';
      return '';
    }

    function semanticTokens(text, lineClass, codeLike) {
      if (lineClass) return [{text, cls: lineClass}];
      const tokens = [];
      let last = 0;
      CODE_TOKEN.lastIndex = 0;
      let match;
      while ((match = CODE_TOKEN.exec(text))) {
        if (match.index > last) appendToken(tokens, text.slice(last, match.index), '');
        appendToken(tokens, match[0], tokenClass(match[0], codeLike));
        last = CODE_TOKEN.lastIndex;
      }
      if (last < text.length) appendToken(tokens, text.slice(last), '');
      return tokens;
    }

    function tokenizeLogLine(line, ansiState, visible) {
      const trimmed = visible.trim();
      const lineClass = /^\s+at\s/.test(visible) || /^\s*\.\.\. \d+ more\s*$/.test(visible)
        ? 'dpr-hl-muted'
        : /^\s*(?:Caused by:\s*)?(?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error|Throwable)\b/.test(trimmed)
          ? 'dpr-hl-error'
          : /^\s*(?:\/\/|#(?:\s|$))/.test(visible) ? 'dpr-hl-comment' : '';
      const codeLike = /[{};]|=>|\b(?:const|let|var|function|def|class|public|private|static|return|import|package)\b/.test(visible);
      const tokens = [];
      const flush = text => {
        if (!text) return;
        const cls = ansiClass(ansiState);
        if (cls || ansiState.color) appendToken(tokens, text, cls, ansiState.color);
        else for (const token of semanticTokens(text, lineClass, codeLike)) appendToken(tokens, token.text, token.cls);
      };
      let plain = '';
      let last = 0;
      let match;
      ANSI_SEQ_RE.lastIndex = 0;
      while ((match = ANSI_SEQ_RE.exec(line))) {
        plain += line.slice(last, match.index);
        last = ANSI_SEQ_RE.lastIndex;
        if (match[1] !== undefined) {
          flush(plain);
          plain = '';
          applyAnsi(match[1], ansiState);
        }
      }
      plain += line.slice(last);
      flush(plain);
      return tokens;
    }

    function highlightLog(text) {
      const ansiState = {};
      const tokens = [];
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const visible = line.includes('\x1b') ? stripAnsi(line) : line;
        for (const token of tokenizeLogLine(line, ansiState, visible)) appendToken(tokens, token.text, token.cls, token.color);
        if (i < lines.length - 1) appendToken(tokens, '\n', '');
      }
      return tokens;
    }
    // ---- end log highlighting ----

    function PlayIcon() {
      return h('svg', {viewBox: '0 0 16 16', 'aria-hidden': true, fill: 'currentColor'},
        h('path', {d: 'M4.2 2.7v10.6L13.2 8z'}));
    }

    function StopIcon() {
      return h('svg', {viewBox: '0 0 16 16', 'aria-hidden': true, fill: 'currentColor'},
        h('rect', {x: 3.2, y: 3.2, width: 9.6, height: 9.6, rx: 1.5}));
    }

    function DotsIcon() {
      return h('svg', {viewBox: '0 0 16 16', 'aria-hidden': true, fill: 'currentColor'},
        h('circle', {cx: 8, cy: 3.2, r: 1.15}), h('circle', {cx: 8, cy: 8, r: 1.15}), h('circle', {cx: 8, cy: 12.8, r: 1.15}));
    }

    function ChevronIcon() {
      return h('svg', {viewBox: '0 0 12 12', 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'dpr-toolbar-chevron'},
        h('path', {d: 'M2.5 4.4L6 7.9l3.5-3.5'}));
    }

    function ConfigIcon({kind}) {
      const key = KIND[kind] ? kind : 'command';
      const letter = {frontend: 'F', spring: 'S', idea: 'I', command: 'C'}[key];
      return h('span', {className: `dpr-cfg-icon dpr-cfg-icon-${key}`, 'aria-hidden': true}, letter);
    }

    function readStore(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch { return fallback; }
    }

    function writeStore(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch {}
    }

    function serviceStatus(run) {
      if (run.status !== 'running' || !run.readiness) return run.status;
      return run.readiness === 'failed' ? 'unready' : run.readiness;
    }

    const PROBES = {
      tcp: {key: 'port', label: 'TCP 端口', placeholder: '8080', hint: '连接本机 127.0.0.1 的指定端口。'},
      http: {key: 'url', label: 'HTTP 地址', placeholder: 'http://127.0.0.1:8080/health', hint: '仅限本机 http:// 地址，GET 返回 2xx 即就绪。'},
      log: {key: 'keyword', label: '日志关键字', placeholder: 'Started Application', hint: '按原文匹配启动日志，不使用正则表达式。'},
    };

    function ReadinessFields({value, onChange}) {
      const probe = PROBES[value?.type];
      return h('div', {className: 'dpr-form-grid'},
        h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '就绪检测'),
          h('select', {className: 'dpr-input', value: value?.type || '', onChange: event => {
            const type = event.target.value;
            onChange(type ? {type, timeoutMs: value?.timeoutMs || 30000} : null);
          }}, h('option', {value: ''}, '不检测'), Object.entries(PROBES).map(([type, field]) =>
            h('option', {key: type, value: type}, field.label))),
          h('span', {className: 'dpr-hint'}, probe?.hint || '组合启动时只等待此进程启动，不验证服务可用性。')),
        probe && h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '超时（毫秒）'),
          h('input', {className: 'dpr-input', type: 'number', min: 1, max: 3600000, required: true, value: value.timeoutMs ?? 30000,
            onChange: event => onChange({...value, timeoutMs: event.target.value ? Number(event.target.value) : ''})})),
        probe && h('label', {className: 'dpr-field', style: {gridColumn: '1 / -1'}}, h('span', {className: 'dpr-label'}, probe.label),
          h('input', {className: 'dpr-input', key: probe.key, placeholder: probe.placeholder, required: true,
            ...(probe.key === 'port' ? {type: 'number', min: 1, max: 65535} : probe.key === 'url' ? {type: 'url'} : {maxLength: 1024}),
            value: value[probe.key] ?? '', onChange: event => {
              const text = event.target.value;
              onChange({...value, [probe.key]: probe.key === 'port' && text ? Number(text) : text});
            }})));
    }

    function Status({status}) {
      return h('span', {className: `dpr-status dpr-status-${status || 'idle'}`},
        h('i', {className: 'dpr-dot'}), STATUS[status] || status || STATUS.idle);
    }

    function Issues({issues, error}) {
      if (!issues || !issues.length) return null;
      return h('div', {className: 'dpr-issues' + (error ? ' dpr-issues-error' : ''), role: 'note'},
        h('strong', null, error ? '需要处理' : '识别提示'),
        h('ul', null, issues.map((message, index) => h('li', {key: index}, message))));
    }

    function EnvBlock({env, show, onToggle}) {
      const entries = Object.entries(env || {});
      return h('div', {className: 'dpr-field'},
        h('div', {className: 'dpr-label-row'},
          h('span', {className: 'dpr-label'}, '环境变量'),
          entries.length ? h('button', {type: 'button', className: 'dpr-btn-link', onClick: onToggle}, show ? '隐藏值' : '显示值') : null),
        entries.length === 0
          ? h('span', {className: 'dpr-muted dpr-small'}, '未设置')
          : h('div', {className: 'dpr-env'}, entries.map(([key, value]) => h('div', {key, className: 'dpr-env-row'},
            h('span', {className: 'dpr-env-key'}, key), h('span', {className: 'dpr-env-eq'}, '='),
            h('code', {className: 'dpr-env-val'}, show ? value : '••••••')))));
    }

    function CandidateCard({candidate, sessionId, busy, onSave}) {
      const [showEnv, setShowEnv] = useState(false);
      const issues = candidate.issues || [];
      const notes = candidate.notes || [];
      const rows = previewRows(candidate.metadata);
      const saved = !!candidate.saved;
      const saving = busy === `save:${candidate.id}`;
      return h('article', {className: 'dpr-candidate' + (issues.length ? ' dpr-has-issues' : '')},
        h('div', {className: 'dpr-candidate-head'},
          h('div', {style: {minWidth: 0}},
            h('h4', {className: 'dpr-candidate-name'}, candidate.name || '未命名配置'),
            h('div', {className: 'dpr-candidate-tags'},
              h('span', {className: 'dpr-badge'}, KIND[candidate.kind] || candidate.kind || '配置'),
              saved ? h('span', {className: 'dpr-badge dpr-badge-saved'}, '已保存') : null,
              candidate.requiresSelection && !saved ? h('span', {className: 'dpr-badge dpr-badge-warn'}, '多个入口，请选择') : null,
              issues.length ? h('span', {className: 'dpr-badge dpr-badge-warn'}, `${issues.length} 个问题`) : null)),
          h('button', {type: 'button', className: 'dpr-btn dpr-btn-small' + (saved ? '' : ' dpr-btn-primary'),
            disabled: saved || !!busy || !sessionId, onClick: () => onSave(candidate)},
            saved ? '已保存' : saving ? '保存中…' : issues.length ? '保存草稿' : '保存为配置')),
        h('div', {className: 'dpr-candidate-line'}, h('code', null, commandLine(candidate))),
        h('div', {className: 'dpr-candidate-line dpr-muted dpr-small'}, `工作目录 ${candidate.cwd || '.'}`),
        notes.length ? h('div', {className: 'dpr-notes'}, notes.map((message, index) => h('div', {key: index}, message))) : null,
        h(Issues, {issues}),
        h('details', {className: 'dpr-details'},
          h('summary', null, '识别详情与预览'),
          h('div', {className: 'dpr-details-body'},
            rows.length ? h('div', {className: 'dpr-kv'}, rows.flatMap(([key, value], index) => [
              h('div', {key: `k-${index}`, className: 'dpr-kv-key'}, key),
              h('div', {key: `v-${index}`, className: 'dpr-kv-val'}, value)])) : h('span', {className: 'dpr-muted dpr-small'}, '没有额外的识别信息。'),
            h(EnvBlock, {env: candidate.env, show: showEnv, onToggle: () => setShowEnv(v => !v)}))));
    }

    const logLevels = {ERROR: LEVEL_ERROR, WARN: LEVEL_WARN, INFO: LEVEL_INFO, DEBUG: LEVEL_DEBUG};

    function mergeLog(previous, result) {
      let text = result.reset === false && previous && previous.runId === result.runId
        ? previous.text + result.text : result.text;
      const limit = 128 * 1024;
      if (text.length > limit) {
        const marker = '…[较早日志已截断]…\n';
        let start = text.length - limit + marker.length;
        if (/[\uDC00-\uDFFF]/.test(text[start])) start++;
        text = marker + text.slice(start);
      }
      return {...result, text};
    }

    function pollVisible(task, delay) {
      let timer, pending = false, queued = false, stopped = false;
      const current = () => !stopped && !document.hidden && !queued;
      async function wake() {
        clearTimeout(timer);
        if (stopped || document.hidden) return;
        if (pending) { queued = true; return; }
        pending = true;
        try {
          do {
            queued = false;
            await task(current);
          } while (queued && !stopped && !document.hidden);
        } finally {
          pending = false;
          if (!stopped && !document.hidden) timer = setTimeout(wake, delay);
        }
      }
      document.addEventListener('visibilitychange', wake);
      wake();
      return {wake, stop() {
        stopped = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', wake);
      }};
    }

    function CompoundEditor({draft, setDraft, configs, nameOf, busy, save}) {
      const {members} = draft;
      const selected = new Map(members.map(member => [member.id, member]));
      const update = next => setDraft({...draft, members: next});
      const toggle = id => update(selected.has(id)
        ? members.filter(m => m.id !== id).map(m => ({...m, dependsOn: m.dependsOn.filter(dep => dep !== id)}))
        : [...members, {id, dependsOn: []}]);
      const toggleDependency = (id, dep) => update(members.map(m => m.id !== id ? m : {...m,
        dependsOn: m.dependsOn.includes(dep) ? m.dependsOn.filter(key => key !== dep) : [...m.dependsOn, dep]}));
      return h('form', {className: 'dpr-editor', onSubmit: event => { event.preventDefault(); save(draft); }},
        h('div', {className: 'dpr-editor-head'}, h('h3', null, draft.id ? '编辑启动组合' : '新建启动组合'),
          h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', disabled: busy, onClick: () => setDraft(null)}, '取消')),
        h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '组合名称'),
          h('input', {className: 'dpr-input', required: true, maxLength: 200, autoFocus: true, placeholder: '例如：本地全栈环境',
            value: draft.name, onChange: event => setDraft({...draft, name: event.target.value})})),
        h('div', {className: 'dpr-small dpr-muted'}, '勾选要启动的服务。无依赖的服务并行启动；有依赖时等待上游就绪，未设置检测则只等待进程启动。'),
        grouped(configs, config => {
          const {id} = config;
          const member = selected.get(id);
          return h('div', {className: 'dpr-candidate dpr-member', key: id},
            h('label', {className: 'dpr-check'}, h('input', {type: 'checkbox', checked: !!member, onChange: () => toggle(id)}),
              h('strong', null, nameOf(id)), h('span', {className: 'dpr-muted'}, PROBES[config.readiness?.type]?.label || '不检测')),
            member && members.length > 1 && h('div', {className: 'dpr-detail-actions', role: 'group', 'aria-label': `${nameOf(id)} 的依赖`},
              h('span', {className: 'dpr-label'}, '依赖'), members.filter(item => item.id !== id).map(({id: dep}) =>
                h('label', {className: 'dpr-check', key: dep}, h('input', {type: 'checkbox', checked: member.dependsOn.includes(dep),
                  onChange: () => toggleDependency(id, dep)}), nameOf(dep)))));
        }),
        h('div', {className: 'dpr-form-actions'}, h('span', {className: 'dpr-label'}, `已选 ${members.length} 个服务`),
          h('button', {className: 'dpr-btn dpr-btn-primary', type: 'submit', disabled: busy || !draft.name.trim() || !members.length}, '保存组合')));
    }

    function CompoundDetails({compound, run, nameOf, busy, act, edit, viewLog, confirm, setConfirm}) {
      const {id, members} = compound;
      const status = run?.status || 'idle';
      const active = !['idle', 'stopped'].includes(status);
      const done = members.filter(m => ['ready', 'running'].includes(run?.members[m.id]?.status)).length;
      const button = (label, disabled, onClick, style = '') => h('button', {type: 'button',
        className: 'dpr-btn ' + style, disabled: busy || disabled, onClick}, label);
      return h(React.Fragment, null,
        h('div', {className: 'dpr-detail-head'},
          h('div', null, h('h3', {className: 'dpr-detail-name'}, compound.name),
            h('div', {className: 'dpr-detail-sub'}, h(Status, {status}), active ? `已启动 ${done}/${members.length}` : `${members.length} 个服务`)),
          h('div', {className: 'dpr-detail-actions'},
            button('启动', active, () => act('startCompound', id), 'dpr-btn-primary'),
            button('停止', !active || status === 'stopping', () => act('stopCompound', id)),
            button('重启', status === 'stopping' || status === 'starting', () => act('restartCompound', id)),
            button('编辑', active, () => edit(compound)),
            button('删除', active, () => setConfirm(id), 'dpr-btn-danger'))),
        confirm === id && !active && h('div', {className: 'dpr-confirm', role: 'alertdialog'},
          h('span', null, '仅删除组合，保留各项启动配置。'), h('div', {className: 'dpr-confirm-actions'},
            button('取消', false, () => setConfirm(null)), button('确认删除', false, () => act('removeCompound', id), 'dpr-btn-danger'))),
        status === 'starting' && h('progress', {className: 'dpr-progress', 'aria-label': '组合启动进度', value: done, max: members.length}),
        h('span', {className: 'dpr-small dpr-muted'}, '停止或重启组合不会停止此前独立启动的服务。',
          status === 'failed' && '部分服务可能仍在运行，请先停止组合再编辑，或直接重启。'),
        members.map(member => {
          const state = run?.members[member.id];
          const reused = !state?.owned && ['running', 'ready'].includes(state?.status);
          return h('div', {className: 'dpr-candidate dpr-member', key: member.id},
            h('div', {className: 'dpr-candidate-head'}, h('strong', {className: 'dpr-candidate-name'}, nameOf(member.id)),
              h('div', {className: 'dpr-detail-actions dpr-small'}, reused && h('span', {className: 'dpr-badge'}, '复用'),
                h(Status, {status: state?.status}), button('查看日志', false, () => viewLog(member.id), 'dpr-btn-small'))),
            h('span', {className: 'dpr-hint'}, member.dependsOn.length ? `依赖：${member.dependsOn.map(nameOf).join('、')}` : '无依赖'),
            state?.error && h('div', {className: 'dpr-small dpr-hl-error'}, state.error));
        }));
    }

    function filterLogLines(text, query, level) {
      const keyword = query.trim().toLowerCase();
      if (!keyword && !level) return text;
      return text.split('\n').filter(line => {
        const visible = stripAnsi(line);
        if (!visible.toLowerCase().includes(keyword)) return false;
        if (!level) return true;
        const tag = visible.match(/\b(?:fatal|error|severe|warn(?:ing)?|info|debug|trace)\b/i);
        return tag && logLevels[level].has(tag[0].toUpperCase());
      }).join('\n');
    }

    function LogDock({sessionId, id, log, currentRun, clear, busy}) {
      const [query, setQuery] = useState('');
      const [level, setLevel] = useState('');
      const [historyId, setHistoryId] = useState('');
      const [snapshot, setSnapshot] = useState(null);
      const [error, setError] = useState('');
      const [confirm, setConfirm] = useState(false);
      const logRef = useRef(null);
      const follow = useRef(true);
      const history = log.history || [];
      const selected = historyId && history.find(item => item.runId === historyId);
      useEffect(() => {
        setError('');
        if (!historyId) return;
        if (!selected) { setHistoryId(''); setSnapshot(null); return; }
        let cancelled = false;
        rpc(sessionId, 'log', {id, historyId}).then(result => {
          if (!cancelled) setSnapshot(result);
        }, e => { if (!cancelled) setError(e.message); });
        return () => { cancelled = true; };
      }, [sessionId, id, historyId, selected?.runId]);
      const source = historyId ? (selected && snapshot?.runId === historyId ? snapshot : null) : log;
      const status = historyId ? selected : currentRun;
      const text = useMemo(() => filterLogLines(source?.text || '', query, level), [source?.text, query, level]);
      const nodes = useMemo(() => highlightLog(text).map((token, index) => token.cls
        ? h('span', {key: index, className: token.cls, style: token.color ? {color: token.color} : undefined}, token.text)
        : token.color ? h('span', {key: index, style: {color: token.color}}, token.text) : token.text), [text]);
      useEffect(() => { follow.current = !historyId; }, [historyId, source?.runId]);
      useEffect(() => {
        if (logRef.current && (historyId || follow.current)) logRef.current.scrollTop = historyId ? 0 : logRef.current.scrollHeight;
      }, [text, historyId, source?.runId]);

      async function download() {
        setError('');
        try {
          const result = await rpc(sessionId, 'exportLog', {id, historyId: source.runId});
          const content = stripAnsi(filterLogLines(result.text, query, level));
          if (!content) throw new Error('脱敏后没有匹配的日志。');
          const link = document.createElement('a');
          link.download = `run-${source.runId}.log`;
          link.href = URL.createObjectURL(new Blob([content], {type: 'text/plain;charset=utf-8'}));
          try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
        } catch (e) { setError(e.message); }
      }
      return h('div', {className: 'dpr-field dpr-log-dock'},
        h('div', {className: 'dpr-log-head'},
          h('span', null, historyId ? '历史输出' : '运行输出'),
          status && h('span', {className: 'dpr-log-status'},
            h(Status, {status: serviceStatus(status)}),
            status.pid ? `PID ${status.pid}` : '',
            status.exitCode != null ? `退出码 ${status.exitCode}` : '', fmtTime(status.endedAt))),
        h('div', {className: 'dpr-log-tools'},
          h('select', {className: 'dpr-input', 'aria-label': '选择运行记录', value: historyId,
            onChange: e => { setHistoryId(e.target.value); setConfirm(false); }},
            h('option', {value: ''}, '最近一次'),
            history.slice(1).map((item, i) => h('option', {value: item.runId, key: item.runId}, `${i + 1} 次前 · ${fmtTime(item.startedAt)}`))),
          h('input', {type: 'search', className: 'dpr-input', 'aria-label': '搜索日志', placeholder: '搜索日志', value: query, onChange: e => setQuery(e.target.value)}),
          h('select', {className: 'dpr-input', 'aria-label': '日志级别', value: level, onChange: e => setLevel(e.target.value)},
            h('option', {value: ''}, '全部级别'), Object.keys(logLevels).map(key => h('option', {key, value: key}, key))),
          h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', disabled: !text || !source?.runId,
            title: '按筛选导出，已隐藏已知敏感值，分享前请复查', onClick: download}, '导出'),
          h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', disabled: busy || history.length < 2, onClick: () => setConfirm(true)}, '清理历史')),
        confirm && h('div', {className: 'dpr-confirm', role: 'alertdialog', 'aria-label': '清理历史日志'},
          h('span', null, '只保留最近一次运行的日志？其他日志清理后无法恢复。'),
          h('div', {className: 'dpr-confirm-actions'},
            h('button', {type: 'button', autoFocus: true, className: 'dpr-btn', onClick: () => setConfirm(false)}, '取消'),
            h('button', {type: 'button', className: 'dpr-btn dpr-btn-danger', disabled: busy, onClick: () => { setConfirm(false); clear(); }}, '确认清理'))),
        error && h('div', {role: 'alert'}, error),
        h('pre', {className: 'dpr-log' + (text ? '' : ' dpr-log-empty'), ref: logRef, tabIndex: 0, role: 'log', 'aria-label': '运行输出',
          onScroll: ({currentTarget: el}) => {
            if (el.scrollHeight > el.clientHeight) follow.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
          }},
          text ? nodes : source?.text ? '没有匹配的日志。' : historyId ? (source || error ? '暂无输出。' : '正在读取历史日志…')
            : currentRun.status === 'running' ? '正在启动，等待输出…' : '点击「运行」后在这里查看实时输出。'));
    }

    function ProjectRunPanel({sessionId, onClose, initialSelectedId, onSelect, onRun, navigation}) {
      const [configs, setConfigs] = useState([]);
      const [runs, setRuns] = useState({});
      const [compounds, setCompounds] = useState([]);
      const [compoundRuns, setCompoundRuns] = useState({});
      const [compoundId, setCompoundId] = useState(null);
      const [draft, setDraft] = useState(null);
      const [confirmCompound, setConfirmCompound] = useState(null);
      const [candidates, setCandidates] = useState([]);
      const [warnings, setWarnings] = useState([]);
      const [selectedId, setSelectedId] = useState(initialSelectedId || null);
      const [tab, setTab] = useState('configs');
      const [loading, setLoading] = useState(true);
      const [scanning, setScanning] = useState(false);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [output, setOutput] = useState(null);
      const log = output && output.id === selectedId && output.sessionId === sessionId ? output : {text: ''};
      const polling = useRef(null);
      const [revealedId, setRevealedId] = useState(null);
      const [editing, setEditing] = useState(null);
      const [confirmDelete, setConfirmDelete] = useState(null);
      const selectedIdRef = useRef(initialSelectedId || null);
      const onSelectRef = useRef(onSelect);
      const onRunRef = useRef(onRun);
      const dialogRef = useRef(null);
      const dirty = useRef(false);
      const compoundDirty = useRef(false);
      const canLeave = changed => !busy && (!changed || window.confirm('有未保存的更改，确定放弃吗？'));
      const leave = (target = dirty) => {
        if (!canLeave(target.current)) return false;
        target.current = false;
        return true;
      };
      const close = () => { if (canLeave(dirty.current || compoundDirty.current)) onClose(); };
      const cancelEdit = () => { if (leave()) { setEditing(null); setError(''); } };
      const viewLog = id => {
        if (!leave()) return;
        setSelectedId(id); setEditing(null); setConfirmDelete(null); setTab('configs');
      };
      useEffect(() => {
        navigation.current = viewLog;
        const escape = event => { if (event.key === 'Escape') close(); };
        window.addEventListener('keydown', escape);
        return () => { navigation.current = null; window.removeEventListener('keydown', escape); };
      });

      useEffect(() => {
        selectedIdRef.current = selectedId;
        setRevealedId(null);
        polling.current?.wake();
      }, [selectedId]);
      useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
      useEffect(() => { onRunRef.current = onRun; }, [onRun]);
      useEffect(() => { if (selectedId) onSelectRef.current?.(selectedId); }, [selectedId]);
      useEffect(() => {
        if (dialogRef.current) dialogRef.current.focus();
      }, []);

      const applyData = useCallback((data) => {
        const nextConfigs = data.configs || [];
        setConfigs(nextConfigs);
        setRuns(data.runs || {});
        setCompounds(data.compounds || []);
        setCompoundRuns(data.compoundRuns || {});
        setSelectedId(previous => {
          const next = previous && nextConfigs.some(config => config.id === previous)
            ? previous : (nextConfigs[0] ? nextConfigs[0].id : null);
          selectedIdRef.current = next;
          return next;
        });
      }, []);

      const refresh = useCallback(async () => {
        if (!sessionId) return;
        const data = await rpc(sessionId, 'list');
        applyData(data);
      }, [sessionId, applyData]);

      useEffect(() => {
        if (!sessionId) {
          setError('当前没有选中的会话，无法确定项目目录。');
          setLoading(false);
          return;
        }
        const logs = new Map();
        let initial = true;
        setLoading(true);
        polling.current = pollVisible(async current => {
          try {
            const data = await rpc(sessionId, 'list');
            if (!current()) return;
            applyData(data);
            const ids = new Set(data.configs.map(config => config.id));
            for (const key of logs.keys()) if (!ids.has(key)) logs.delete(key);
            if (initial) setError('');
            const id = selectedIdRef.current;
            if (ids.has(id)) {
              const previous = logs.get(id);
              try {
                const result = await rpc(sessionId, 'log', {id, runId: previous?.runId, cursor: previous?.cursor});
                if (!current() || id !== selectedIdRef.current) return;
                const next = mergeLog(previous, result);
                logs.set(id, next);
                setOutput({...next, id, sessionId});
              } catch { /* Configuration may have been removed. Retry on next tick. */ }
            }
          } catch (e) {
            if (current() && initial) setError(e.message);
          } finally {
            if (current() && initial) { initial = false; setLoading(false); }
          }
        }, 1500);
        return () => { polling.current.stop(); polling.current = null; };
      }, [sessionId, applyData]);

      const selected = configs.find(config => config.id === selectedId) || null;
      const run = selected ? (runs[selected.id] || {status: 'idle'}) : {status: 'idle'};
      const active = run.status === 'running' || run.status === 'stopping';

      const act = async (op, id, successMessage) => {
        if (!sessionId || !id || busy) return;
        setBusy(`${op}:${id}`);
        setError('');
        setNotice('');
        try {
          await rpc(sessionId, op, {id});
          if (op === 'removeCompound') setConfirmCompound(null);
          if (op.endsWith('Compound')) await refresh();
          if (op === 'start' || op === 'restart') setOutput(null);
          if (op === 'start' || op === 'restart') onRunRef.current?.(id);
          if (successMessage) setNotice(successMessage);
        } catch (e) {
          setError(e.message);
        } finally { polling.current?.wake(); setBusy(''); }
      };

      const scan = async () => {
        if (!sessionId || scanning) return;
        setScanning(true);
        setError('');
        setNotice('');
        try {
          const data = await rpc(sessionId, 'scan');
          applyData(data);
          setCandidates(data.candidates || []);
          setWarnings(data.warnings || []);
          if (!dirty.current && !compoundDirty.current) setTab('import');
          setNotice(data.added && data.added.length
            ? `已自动生成 ${data.added.length} 条配置。查看扫描结果，或切换到「项目配置」运行。`
            : '扫描完成。没有需要自动保存的新配置。');
        } catch (e) { setError(e.message); }
        finally { setScanning(false); }
      };

      const saveCandidate = async (candidate) => {
        if (!sessionId || !canLeave(dirty.current)) return;
        setBusy(`save:${candidate.id}`);
        setError('');
        setNotice('');
        try {
          await rpc(sessionId, 'save', {config: candidate});
          await refresh();
          setCandidates(previous => previous.map(item => item.id === candidate.id ? {...item, saved: true} : item));
          setSelectedId(candidate.id);
          dirty.current = false;
          setEditing(null);
          setTab('configs');
          setNotice(candidate.issues && candidate.issues.length
            ? '已保存为草稿。请编辑并处理识别问题后再运行。'
            : '已保存为项目启动配置。');
        } catch (e) { setError(e.message); }
        finally { setBusy(''); }
      };

      const loadWorktrees = async () => {
        if (!sessionId) return;
        try {
          const data = await rpc(sessionId, 'worktrees');
          const options = data && Array.isArray(data.worktrees) ? data.worktrees : [];
          setEditing(previous => previous ? {...previous, worktreeOptions: options} : previous);
        } catch {}
      };

      const openNew = () => {
        setError('');
        setNotice('');
        setConfirmDelete(null);
        setEditing({
          id: newConfigId(), name: '', root: '', cwd: '.', command: '',
          argsText: '', envText: '', kind: 'command', issues: [], isNew: true, original: null, clearIssues: false,
        });
        loadWorktrees();
        setTab('configs');
      };

      const openEdit = (config, copy = false) => {
        if (copy) config = copyDraft(config);
        const {args, env} = withMetadataDefaults(config);
        setError('');
        setNotice('');
        setConfirmDelete(null);
        setEditing({
          ...config,
          args, env,
          argsText: args.join('\n'),
          beforeCommand: config.beforeRun?.command || '',
          beforeArgs: (config.beforeRun?.args || []).join('\n'),
          envText: envToText(env),
          isNew: copy, original: config, clearIssues: false,
        });
        loadWorktrees();
        setTab('configs');
      };

      const saveEditor = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!editing || !sessionId || busy) return;
        setError('');
        setNotice('');
        try {
          const lines = (text, original = []) => text === original.join('\n') ? original :
            text.split('\n').map(line => line.replace(/\r$/, '')).filter(line => line.trim().length > 0);
          const args = lines(editing.argsText, editing.original?.args);
          const before = editing.beforeCommand?.trim();
          if (!before && editing.beforeArgs?.trim()) throw new Error('请填写启动前命令或清空启动前参数。');
          const env = parseEnvText(editing.envText);
          const config = {...(editing.original || {}),
            group: editing.group || '',
            root: String(editing.root || '').trim() || null,
            readiness: editing.readiness || null,
            envFile: editing.envFile?.trim() || null,
            beforeRun: before ? {command: before, args: lines(editing.beforeArgs || '', editing.original?.beforeRun?.args)} : null,
            id: editing.id, kind: editing.kind || editing.original?.kind || 'command',
            name: String(editing.name || '').trim(), cwd: String(editing.cwd || '.').trim() || '.',
            command: String(editing.command || ''), args, env};
          if (editing.issues && editing.issues.length) {
            if (editing.clearIssues) {
              if (!config.command.trim()) throw new Error('清除识别问题前，请先填写启动命令。');
              config.issues = [];
            } else {
              config.issues = editing.issues.slice();
            }
          } else {
            config.issues = [];
          }
          if (!config.name) throw new Error('请填写配置名称。');
          if (!config.command.trim() && config.issues.length === 0) throw new Error('请填写启动命令，或保留识别问题作为草稿保存。');
          if (config.metadata && ['spring', 'idea'].includes(config.kind)) config.metadata = {...config.metadata, fieldsApplied: true};
          setBusy(`editor:${config.id}`);
          const saved = await rpc(sessionId, 'save', {config});
          await refresh();
          dirty.current = false;
          setSelectedId(saved.config.id);
          setEditing(null);
          setTab('configs');
          setNotice(config.issues.length ? '草稿已保存。处理识别问题后才能运行。' : '配置已保存。');
        } catch (e) { setError(e.message); }
        finally { setBusy(''); }
      };

      const removeSelected = async (id) => {
        if (!id || busy) return;
        setBusy(`remove:${id}`);
        setError('');
        setNotice('');
        try {
          await rpc(sessionId, 'remove', {id});
          setConfirmDelete(null);
          setEditing(null);
          await refresh();
          setNotice('配置已删除，项目文件未改动。');
        } catch (e) { setError(e.message); }
        finally { setBusy(''); }
      };

      const renderEditor = () => {
        const e = editing;
        const update = (key, transform) => event => {
          const value = transform ? transform(event.target.value) : event.target.value;
          setEditing(previous => ({...previous, [key]: value}));
        };
        const spring = springFields(e);
        const hasIssues = e.issues && e.issues.length > 0;
        return h('form', {className: 'dpr-editor', onSubmit: saveEditor},
          h('div', {className: 'dpr-editor-head'},
            h('h3', null, e.isNew ? '新建启动配置' : '编辑启动配置'),
            h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', onClick: cancelEdit}, '取消')),
          h(Issues, {issues: e.issues, error: true}),
          h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '分组'),
            h('input', {className: 'dpr-input', value: e.group || '', maxLength: 80, onChange: update('group'), placeholder: '未分组'})),
          h('div', {className: 'dpr-form-grid'},
          h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '配置名称'),
            h('input', {className: 'dpr-input', value: e.name, onChange: update('name'), placeholder: '例如：订单服务', autoFocus: e.isNew})),
            h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '工作目录'),
              h('input', {className: 'dpr-input', value: e.cwd, onChange: update('cwd'), placeholder: '.'}),
              h('span', {className: 'dpr-hint'}, '相对于启动根目录的路径，例如 . 或 apps/web。'))),
          h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动根目录（可选）'),
            h('input', {className: 'dpr-input', value: e.root || '', onChange: update('root'), list: 'dpr-worktree-options',
              placeholder: '留空使用当前会话项目；可输入或选择工作树根目录'}),
            h('datalist', {id: 'dpr-worktree-options'}, (e.worktreeOptions || []).map(item => h('option', {key: item, value: item}))),
            h('span', {className: 'dpr-hint'}, '可输入相对或绝对路径，或从已有工作树中选择；工作目录、环境文件、启动前命令和相对路径命令都相对于它解析。')),
          h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动命令'),
            h('input', {className: 'dpr-input', value: e.command, onChange: update('command'), placeholder: '例如：pnpm dev 或 ./mvnw spring-boot:run'}),
             h('span', {className: 'dpr-hint'}, '直接执行程序，不经过 shell。相对路径命令按工作目录解析。')),
          spring?.inputs && h('div', {className: 'dpr-form-grid'}, spring.inputs.map(field =>
            h('label', {key: field.label, className: 'dpr-field'}, h('span', {className: 'dpr-label'}, field.label),
              h('input', {className: 'dpr-input', value: field.value, disabled: !!field.disabled, onChange: update(field.key, field.change)})))),
          spring?.warning && h('span', {className: 'dpr-hint'}, spring.warning),
          h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '环境文件（可选）'),
            h('input', {className: 'dpr-input', value: e.envFile || '', onChange: update('envFile'), placeholder: '相对项目根目录，例如 .env.local'})),
          h('div', {className: 'dpr-form-grid'},
            h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动前命令（可选）'),
              h('input', {className: 'dpr-input', value: e.beforeCommand || '', onChange: update('beforeCommand'), placeholder: '例如 npm'}),
              h('span', {className: 'dpr-hint'}, '与主程序共用工作目录和环境，失败时不启动主程序。')),
            h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动前参数'),
              h('textarea', {className: 'dpr-textarea', value: e.beforeArgs || '', onChange: update('beforeArgs'), placeholder: '每行一个参数，例如：\nrun\nbuild'}))),
          h(ReadinessFields, {value: e.readiness, onChange: readiness => setEditing(previous => ({...previous, readiness}))}),
          h('div', {className: 'dpr-form-grid'},
            h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '参数'),
              h('textarea', {className: 'dpr-textarea', value: e.argsText, onChange: update('argsText'), placeholder: '每行一个参数，例如：\n--server.port=8080\n--spring.profiles.active=dev'}),
              h('span', {className: 'dpr-hint'}, '每行一个参数，保留空格，不需要额外加引号。')),
            h('label', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '环境变量'),
              h('textarea', {className: 'dpr-textarea', value: e.envText, onChange: update('envText'), placeholder: '每行一个 KEY=VALUE，例如：\nSPRING_PROFILES_ACTIVE=dev'}),
              h('span', {className: 'dpr-hint'}, '值会随配置保存在本机，不会显示在命令预览中。值中的换行写作 \\n，回车写作 \\r。'))),
          h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '命令预览（敏感值已隐藏）'),
            h('code', {className: 'dpr-code'}, commandLine({command: e.command, args: e.argsText.split('\n').filter(arg => arg.trim())}))),
          hasIssues ? h('label', {className: 'dpr-check'},
            h('input', {type: 'checkbox', checked: !!e.clearIssues, onChange: event => setEditing(previous => ({...previous, clearIssues: event.target.checked}))}),
            h('span', null, '我已核对并处理以上识别问题；确认允许保存并运行此配置（清除问题列表）。')) : null,
          h('div', {className: 'dpr-form-actions'},
            h('span', {className: 'dpr-hint', style: {marginRight: 'auto'}}, hasIssues && !e.clearIssues ? '当前保存为草稿；处理识别问题后才能运行。' : '保存不会自动启动服务。'),
            h('button', {type: 'button', className: 'dpr-btn', onClick: cancelEdit}, '取消'),
            h('button', {type: 'submit', className: 'dpr-btn dpr-btn-primary', disabled: busy === `editor:${e.id}`},
              busy === `editor:${e.id}` ? '保存中…' : (hasIssues && !e.clearIssues ? '保存草稿' : '保存配置'))));
      };

      const renderConfig = () => {
        if (editing) return renderEditor();
        if (!selected) {
          return h('div', {className: 'dpr-empty'},
            h('strong', null, loading ? '正在读取项目配置…' : '还没有启动配置'),
            h('span', null, '扫描项目以识别 Spring Boot 入口、IDEA 启动配置和 package.json 脚本，或手动新建一条命令。'),
            h('div', {style: {display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center'}},
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-primary', disabled: scanning || !sessionId, onClick: scan}, scanning ? '扫描中…' : '扫描项目'),
              h('button', {type: 'button', className: 'dpr-btn', disabled: !sessionId, onClick: openNew}, '新建配置')));
        }
        const config = selected;
        const currentRun = runs[config.id] || {status: 'idle'};
        const canRun = !config.issues || config.issues.length === 0;
        const hasCommand = !!config.command;
        const runDisabled = !canRun || !hasCommand || busy !== '' || active;
        const meta = config.metadata || {};
        const rows = previewRows(meta);
        return h(React.Fragment, null,
          h('div', {className: 'dpr-detail-head'},
            h('div', {style: {minWidth: 0}},
              h('h3', {className: 'dpr-detail-name'}, config.name),
              h('div', {className: 'dpr-detail-sub'},
                h('span', {className: 'dpr-badge'}, KIND[config.kind] || config.kind || '命令'),
                h(Status, {status: serviceStatus(currentRun)}),
                config.readiness && h('span', {className: 'dpr-badge'}, PROBES[config.readiness.type]?.label,
                  config.readiness.port ? ` :${config.readiness.port}` : '', ` · ${config.readiness.timeoutMs} ms`))),
            h('div', {className: 'dpr-detail-actions'},
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-primary', disabled: runDisabled,
                title: !hasCommand ? '请先补全启动命令' : !canRun ? '请先编辑并处理识别问题' : '启动配置',
                onClick: () => act('start', config.id, '已请求启动进程。')},
                busy === `start:${config.id}` ? '启动中…' : '运行'),
              h('button', {type: 'button', className: 'dpr-btn', disabled: !active || busy !== '' || currentRun.status === 'stopping',
                onClick: () => act('stop', config.id, '已请求停止，进程树已终止。')},
                busy === `stop:${config.id}` ? '停止中…' : '停止'),
              h('button', {type: 'button', className: 'dpr-btn', disabled: runDisabled && !active || busy !== '' || !canRun || !hasCommand,
                onClick: () => act('restart', config.id, '已请求重启进程。')},
                busy === `restart:${config.id}` ? '重启中…' : '重启'),
              h('button', {type: 'button', className: 'dpr-btn', disabled: busy !== '' || active,
                onClick: () => openEdit(config)}, '编辑'),
              h('button', {type: 'button', className: 'dpr-btn', disabled: !!busy,
                onClick: () => openEdit(config, true)}, '复制'),
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-danger', disabled: busy !== '' || active,
                onClick: () => setConfirmDelete(config.id)}, '删除'))),
          confirmDelete === config.id ? h('div', {className: 'dpr-confirm', role: 'alertdialog'},
            h('span', null, '删除配置不会删除项目文件。运行中的进程必须先停止。'),
            h('div', {className: 'dpr-confirm-actions'},
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', onClick: () => setConfirmDelete(null)}, '取消'),
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-small dpr-btn-danger', disabled: busy === `remove:${config.id}`, onClick: () => removeSelected(config.id)}, '确认删除'))) : null,
          h('div', {className: 'dpr-content-body', tabIndex: 0, role: 'region', 'aria-label': '配置详情'},
          currentRun.error && h('div', {className: 'dpr-banner dpr-banner-error', role: 'alert'}, currentRun.error),
          serviceStatus(currentRun) === 'starting' && h('progress', {className: 'dpr-progress', 'aria-label': '等待服务就绪'}),
          h(Issues, {issues: config.issues, error: true}),
          config.notes && config.notes.length ? h('div', {className: 'dpr-notes'}, config.notes.map((message, index) => h('div', {key: index}, message))) : null,
          h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动命令'),
            h('code', {className: 'dpr-code'}, commandLine(config))),
          config.beforeRun && h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动前命令'),
            h('code', {className: 'dpr-code'}, commandLine(config.beforeRun))),
          config.root && h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '启动根目录'),
            h('code', {className: 'dpr-code'}, config.root)),
          config.envFile && h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '环境文件'),
            h('code', {className: 'dpr-code'}, config.envFile)),
          h('div', {className: 'dpr-field'}, h('span', {className: 'dpr-label'}, '工作目录'),
            h('code', {className: 'dpr-code'}, config.cwd || '.')),
          rows.length ? h('div', {className: 'dpr-kv'}, rows.flatMap(([key, value], index) => [
            h('div', {key: `k-${index}`, className: 'dpr-kv-key'}, key),
            h('div', {key: `v-${index}`, className: 'dpr-kv-val'}, value)])) : null,
          h(EnvBlock, {env: config.env, show: revealedId === config.id, onToggle: () => setRevealedId(v => v === config.id ? null : config.id)})),
          h(LogDock, {key: `${sessionId}:${config.id}`, sessionId, id: config.id, log, currentRun, busy: !!busy,
            clear: () => act('clearHistory', config.id, '已清理历史日志。')}));
      };

      const saveCompound = async compound => {
        if (!sessionId || busy) return;
        setBusy('saveCompound');
        setError('');
        try {
          const saved = await rpc(sessionId, 'saveCompound', {compound});
          compoundDirty.current = false;
          setCompoundId(saved.compound.id);
          setDraft(null);
          await refresh();
          setNotice('组合已保存。');
        } catch (e) { setError(e.message); }
        finally { polling.current?.wake(); setBusy(''); }
      };

      const renderCompounds = () => {
        const selected = compounds.find(item => item.id === compoundId) || compounds[0];
        const names = new Map(), used = new Set(), duplicates = new Set();
        for (const {name, id} of configs) {
          names.set(id, name);
          if (used.has(name)) duplicates.add(name);
          used.add(name);
        }
        const nameOf = id => duplicates.has(names.get(id)) ? `${names.get(id)} (${id})` : names.get(id) || id;
        const edit = value => {
          if (!value && !leave(compoundDirty)) return;
          setDraft(value); setError(''); setNotice(''); setConfirmCompound(null);
        };
        const add = () => { if (leave(compoundDirty)) edit({name: '', members: []}); };
        return h(React.Fragment, null,
          h('aside', {className: 'dpr-side'},
            h('div', {className: 'dpr-side-head'}, h('span', {className: 'dpr-side-title'}, '已保存组合'),
              h('button', {className: 'dpr-btn dpr-btn-small', disabled: !configs.length || !!busy, onClick: add}, '+ 新建')),
            h('div', {className: 'dpr-config-list'}, compounds.map(({id, name, members}) =>
              h('button', {key: id, className: 'dpr-config-item' + (!draft && selected.id === id ? ' dpr-active' : ''),
                'aria-current': !draft && selected.id === id, disabled: !!busy, onClick: () => { if (leave(compoundDirty)) { setDraft(null); setCompoundId(id); setConfirmCompound(null); } }},
                h('span', {className: 'dpr-config-name'}, name), h('span', {className: 'dpr-config-meta'},
                  h(Status, {status: compoundRuns[id]?.status}), `${members.length} 个服务`))))),
          h('section', {className: 'dpr-content dpr-content-scroll'}, draft
            ? h(CompoundEditor, {draft, setDraft: edit, configs, nameOf, busy: !!busy, save: saveCompound})
            : selected ? h(CompoundDetails, {compound: selected, run: compoundRuns[selected.id], nameOf, busy: !!busy,
              act, edit, viewLog, confirm: confirmCompound, setConfirm: setConfirmCompound})
            : h('div', {className: 'dpr-empty'}, h('strong', null, '还没有启动组合'),
              h('span', null, '组合可以并行或按依赖启动多个服务，不改变现有分组。'),
              h('button', {className: 'dpr-btn dpr-btn-primary', disabled: !!busy || !sessionId, onClick: configs.length ? add : () => { if (leave()) openNew(); }},
                configs.length ? '新建组合' : '先新建项目配置'))));
      };

      const renderImport = () => h('div', {className: 'dpr-import'},
        h('div', {className: 'dpr-import-head'},
          h('h3', null, '扫描结果与导入'),
          h('p', null, '扫描只读取项目文件，不安装依赖、不执行脚本。可确定的入口已自动保存；多个候选或存在问题的条目可在此选择、保存草稿或补全。')),
        warnings.length ? h('div', {className: 'dpr-warnings'}, h('strong', null, '扫描提示'), h('ul', null, warnings.map((message, index) => h('li', {key: index}, message)))) : null,
        candidates.length === 0
          ? h('div', {className: 'dpr-empty'}, h('strong', null, '还没有扫描结果'), h('span', null, '点击右上角「扫描项目」，识别当前项目的 Spring Boot 启动类、IDEA 配置与 package.json 脚本。'))
          : candidates.map(candidate => h(CandidateCard, {key: candidate.id, candidate, sessionId, busy, onSave: saveCandidate})));

      return h('div', {className: 'dpr-backdrop', role: 'presentation', onMouseDown: event => { if (event.target === event.currentTarget) close(); }},
        h('div', {className: 'dpr-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': '项目运行配置', tabIndex: -1, ref: dialogRef,
          onChangeCapture: event => { if (event.target.closest('form')) (tab === 'compounds' ? compoundDirty : dirty).current = true; },
          onMouseDown: event => event.stopPropagation()},
          h('div', {className: 'dpr-head'},
            h('div', {className: 'dpr-head-title'},
              h('span', {className: 'dpr-title'}, '运行配置'),
              h('span', {className: 'dpr-sub'}, '当前项目 · 本机执行')),
            h('div', {className: 'dpr-head-actions'},
              h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', disabled: scanning || !!busy || !sessionId, onClick: scan}, scanning ? '扫描中…' : '扫描项目'),
              h('button', {type: 'button', className: 'dpr-icon-btn', 'aria-label': '关闭运行配置', title: '关闭', onClick: close}, '×'))),
          error ? h('div', {className: 'dpr-banner dpr-banner-error', role: 'alert', style: {margin: '10px 20px 0'}},
            h('span', null, error), h('button', {type: 'button', className: 'dpr-banner-close', 'aria-label': '关闭错误', onClick: () => setError('')}, '×')) : null,
          notice ? h('div', {className: 'dpr-banner dpr-banner-notice', role: 'status', style: {margin: '10px 20px 0'}},
            h('span', null, notice), h('button', {type: 'button', className: 'dpr-banner-close', 'aria-label': '关闭提示', onClick: () => setNotice('')}, '×')) : null,
          h('div', {className: 'dpr-tabs', role: 'tablist'},
            h('button', {type: 'button', role: 'tab', 'aria-selected': tab === 'configs', className: 'dpr-tab' + (tab === 'configs' ? ' dpr-tab-active' : ''),
              onClick: () => setTab('configs')}, `项目配置 ${configs.length}`),
            h('button', {type: 'button', role: 'tab', 'aria-selected': tab === 'compounds', className: 'dpr-tab' + (tab === 'compounds' ? ' dpr-tab-active' : ''),
              onClick: () => setTab('compounds')}, `启动组合 ${compounds.length}`),
            h('button', {type: 'button', role: 'tab', 'aria-selected': tab === 'import', className: 'dpr-tab' + (tab === 'import' ? ' dpr-tab-active' : ''),
              onClick: () => setTab('import')}, `扫描与导入${candidates.length ? ` ${candidates.length}` : ''}`)),
          tab === 'compounds' ? h('div', {className: 'dpr-main'}, renderCompounds()) : h('div', {className: 'dpr-main'},
            h('aside', {className: 'dpr-side'},
              h('div', {className: 'dpr-side-head'},
                h('span', {className: 'dpr-side-title'}, '已保存配置'),
                h('button', {type: 'button', className: 'dpr-btn dpr-btn-small', disabled: !sessionId || !!busy, onClick: () => { if (leave()) openNew(); }}, '+ 新建')),
              h('div', {className: 'dpr-config-list'},
                configs.length === 0 ? h('div', {className: 'dpr-side-empty'}, loading ? '正在读取…' : '还没有配置。扫描项目或手动新建。') :
                  grouped(configs, config => {
                    const itemRun = runs[config.id] || {status: 'idle'};
                    return h('button', {key: config.id, type: 'button', className: 'dpr-config-item' + (config.id === selectedId && tab === 'configs' && !editing ? ' dpr-active' : ''),
                      'aria-current': config.id === selectedId ? 'true' : undefined,
                      onClick: () => viewLog(config.id)},
                      h('span', {className: 'dpr-config-name'}, config.name),
                      h('span', {className: 'dpr-config-meta'},
                        h(Status, {status: serviceStatus(itemRun)}),
                        h('span', {className: 'dpr-kind'}, KIND[config.kind] || config.kind || '命令')),
                      config.issues && config.issues.length ? h('span', {className: 'dpr-config-warn'}, `${config.issues.length} 个待处理问题`) : null);
                  }))),
            h('section', {className: 'dpr-content' + (tab === 'import' || editing || !selected ? ' dpr-content-scroll' : '')},
              tab === 'import' ? renderImport() : renderConfig()))));
    }

    function ProjectRunTrigger(props) {
      const sessionId = props.sessionId || (props.session && props.session.id) || null;
      return h(SessionToolbar, {...props, sessionId, key: sessionId});
    }

    function SessionToolbar(props) {
      const portalFactory = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null;
      const sessionId = props.sessionId;
      const navigation = useRef(null);
      const [configs, setConfigs] = useState([]);
      const [runs, setRuns] = useState({});
      const [selectedId, setSelectedId] = useState(null);
      const [recentIds, setRecentIds] = useState([]);
      const [menuOpen, setMenuOpen] = useState(false);
      const [allOpen, setAllOpen] = useState(false);
      const [menuPos, setMenuPos] = useState({top: 0, left: 0, width: 340});
      const [panelOpen, setPanelOpen] = useState(false);
      const [panelSelected, setPanelSelected] = useState(null);
      const [busy, setBusy] = useState('');
      const [toast, setToast] = useState(null);
      const triggerRef = useRef(null);
      const selectedIdRef = useRef(null);
      const sessionRef = useRef(sessionId);

      useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
      useEffect(() => {
        sessionRef.current = sessionId;
        return () => { sessionRef.current = null; };
      }, [sessionId]);

      const rememberRecent = useCallback((id) => {
        if (!id || !sessionId) return;
        setRecentIds(previous => {
          const next = [id, ...previous.filter(item => item !== id)].slice(0, 6);
          writeStore(`dsh-project-run:recent:${sessionId}`, next);
          return next;
        });
        writeStore(`dsh-project-run:selected:${sessionId}`, id);
      }, [sessionId]);

      const refresh = useCallback(async () => {
        if (!sessionId) return;
        try {
          const data = await rpc(sessionId, 'list');
          if (sessionRef.current !== sessionId) return;
          const nextConfigs = data.configs || [];
          setConfigs(nextConfigs);
          setRuns(data.runs || {});
          setSelectedId(previous => {
            if (previous && nextConfigs.some(config => config.id === previous)) return previous;
            const stored = readStore(`dsh-project-run:selected:${sessionId}`, null);
            if (typeof stored === 'string' && nextConfigs.some(config => config.id === stored)) return stored;
            return nextConfigs[0] ? nextConfigs[0].id : null;
          });
        } catch { /* Polling is best-effort; actions surface explicit errors. */ }
      }, [sessionId]);

      const selectConfig = useCallback((id) => {
        setSelectedId(id);
        rememberRecent(id);
        setMenuOpen(false);
        setAllOpen(false);
      }, [rememberRecent]);

      const openPanel = useCallback((id) => {
        if (navigation.current && id) { navigation.current(id); return; }
        setPanelSelected(id || selectedIdRef.current || null);
        setPanelOpen(true);
        setMenuOpen(false);
        setAllOpen(false);
      }, []);

      const handlePanelSelect = useCallback((id) => {
        setSelectedId(id);
        rememberRecent(id);
      }, [rememberRecent]);

      useEffect(() => {
        if (!sessionId) return undefined;
        setConfigs([]);
        setRuns({});
        setSelectedId(null);
        setMenuOpen(false);
        setPanelOpen(false);
        setToast(null);
        const stored = readStore(`dsh-project-run:recent:${sessionId}`, []);
        setRecentIds(Array.isArray(stored) ? stored.filter(item => typeof item === 'string') : []);
      }, [sessionId, refresh]);

      useEffect(() => {
        if (sessionId && !panelOpen) return pollVisible(refresh, 3000).stop;
      }, [sessionId, panelOpen, refresh]);

      useEffect(() => {
        if (sessionId && selectedId) writeStore(`dsh-project-run:selected:${sessionId}`, selectedId);
      }, [sessionId, selectedId]);

      useEffect(() => {
        if (menuOpen) refresh();
      }, [menuOpen, refresh]);

      useEffect(() => {
        if (!menuOpen) return undefined;
        const update = () => {
          const rect = triggerRef.current && triggerRef.current.getBoundingClientRect();
          if (!rect) return;
          const width = Math.min(348, Math.max(260, window.innerWidth - 16));
          const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
          const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 140));
          setMenuPos({top, left, width});
        };
        update();
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
      }, [menuOpen]);

      useEffect(() => {
        if (!menuOpen) return undefined;
        const onKey = event => {
          if (event.key !== 'Escape') return;
          setMenuOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [menuOpen, panelOpen]);

      useEffect(() => {
        if (!toast || toast.type !== 'notice') return undefined;
        const timer = setTimeout(() => setToast(current => current === toast ? null : current), 5000);
        return () => clearTimeout(timer);
      }, [toast]);

      const runConfig = async (id) => {
        if (!sessionId || !id || busy) return;
        const config = configs.find(item => item.id === id);
        if (!config) return;
        if (!config.command || (config.issues && config.issues.length)) {
          setToast({type: 'error', text: !config.command
            ? '该配置缺少启动命令，请先打开「编辑配置」补全。'
            : '该配置还有待处理的识别问题，请先打开「编辑配置」确认。', configId: id});
          return;
        }
        setBusy(`run:${id}`);
        try {
          await rpc(sessionId, 'start', {id});
          if (sessionRef.current !== sessionId) return;
          rememberRecent(id);
          await refresh();
          setToast({type: 'notice', text: `已启动：${config.name}`, configId: id});
        } catch (error) {
          setToast({type: 'error', text: error.message, configId: id});
          await refresh();
        } finally { setBusy(''); }
      };

      const stopConfig = async (id) => {
        if (!sessionId || !id || busy) return;
        setBusy(`stop:${id}`);
        try {
          await rpc(sessionId, 'stop', {id});
          await refresh();
          setToast({type: 'notice', text: '已停止运行。', configId: id});
        } catch (error) {
          setToast({type: 'error', text: error.message, configId: id});
          await refresh();
        } finally { setBusy(''); }
      };

      const selected = configs.find(config => config.id === selectedId) || null;
      const selectedRun = selected ? (runs[selected.id] || {status: 'idle'}) : {status: 'idle'};
      const activeSelected = selectedRun.status === 'running' || selectedRun.status === 'stopping';
      const selectedValid = !!selected && !!selected.command && (!selected.issues || selected.issues.length === 0);
      const canRun = config => !!config && !!config.command && (!config.issues || config.issues.length === 0);
      const recentConfigs = [];
      for (const id of recentIds) {
        const config = configs.find(item => item.id === id);
        if (config && !recentConfigs.some(item => item.id === id)) recentConfigs.push(config);
      }
      const shownRecent = recentConfigs.length ? recentConfigs.slice(0, 5) : configs.slice(0, 4);

      const renderRow = (config, keyPrefix) => {
        const run = runs[config.id] || {status: 'idle'};
        const active = run.status === 'running' || run.status === 'stopping';
        const valid = canRun(config);
        const hasIssues = config.issues && config.issues.length > 0;
        return h('div', {
          key: keyPrefix + config.id,
          className: 'dpr-menu-row' + (config.id === selectedId ? ' dpr-menu-row-active' : ''),
          role: 'menuitemradio', 'aria-checked': config.id === selectedId, tabIndex: 0,
          onClick: () => selectConfig(config.id),
          onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectConfig(config.id); }
          },
        },
        h(ConfigIcon, {kind: config.kind}),
        h('span', {className: 'dpr-menu-name', title: config.name}, config.name),
        active ? h('span', {className: 'dpr-small'}, h(Status, {status: serviceStatus(run)})) : null,
        hasIssues && !active ? h('span', {className: 'dpr-menu-warn', title: config.issues.join('\n')}, `${config.issues.length} 个问题`) : null,
        h('span', {className: 'dpr-menu-row-actions'},
          h('button', {type: 'button', className: 'dpr-icon-action ' + (active ? 'dpr-icon-stop' : 'dpr-icon-run'),
            title: active ? '停止' : valid ? '运行' : hasIssues ? '配置有待处理问题' : '配置缺少启动命令',
            'aria-label': active ? `停止 ${config.name}` : valid ? `运行 ${config.name}` : `配置 ${config.name} 需要编辑`,
            disabled: !!busy || (!active && !valid),
            onClick: event => { event.stopPropagation(); if (active) stopConfig(config.id); else runConfig(config.id); }},
          active ? h(StopIcon) : h(PlayIcon)),
          h('button', {type: 'button', className: 'dpr-icon-action', title: '编辑配置', 'aria-label': `编辑 ${config.name}`,
            onClick: event => { event.stopPropagation(); openPanel(config.id); }}, h(DotsIcon))));
      };

      const menuNode = menuOpen ? h(React.Fragment, null,
        h('div', {className: 'dpr-menu-scrim', onClick: () => setMenuOpen(false)}),
        h('div', {className: 'dpr-menu', role: 'menu', 'aria-label': '运行配置菜单',
          style: {top: menuPos.top, left: menuPos.left, width: menuPos.width}},
          configs.length === 0
            ? h(React.Fragment, null,
              h('div', {className: 'dpr-menu-title'}, '运行配置'),
              h('div', {className: 'dpr-menu-empty'}, '还没有可运行的配置。打开配置面板扫描当前项目或手动新建。'),
              h('div', {className: 'dpr-menu-separator'}),
              h('button', {type: 'button', className: 'dpr-menu-action', onClick: () => openPanel(null)}, '编辑配置…'))
            : h(React.Fragment, null,
              h('div', {className: 'dpr-menu-title'}, '最近配置'),
              shownRecent.map(config => renderRow(config, 'recent-')),
              h('div', {className: 'dpr-menu-separator'}),
              h('button', {type: 'button', className: 'dpr-menu-action', 'aria-expanded': allOpen,
                onClick: () => setAllOpen(value => !value)}, h(ChevronIcon), `全部配置 ${configs.length}`),
              allOpen ? h('div', {className: 'dpr-menu-all'}, grouped(configs, config => renderRow(config, 'all-'))) : null,
              h('div', {className: 'dpr-menu-separator'}),
              h('button', {type: 'button', className: 'dpr-menu-action', onClick: () => openPanel(selectedId)}, '编辑配置…')))) : null;

      const panelNode = panelOpen ? h(ProjectRunPanel, {
        key: sessionId, sessionId, navigation, initialSelectedId: panelSelected,
        onClose: () => setPanelOpen(false),
        onSelect: handlePanelSelect,
        onRun: rememberRecent,
      }) : null;

      const toastNode = toast ? h('div', {
        className: 'dpr-toast ' + (toast.type === 'error' ? 'dpr-toast-error' : 'dpr-toast-notice'),
        role: toast.type === 'error' ? 'alert' : 'status',
      },
      h('span', {className: 'dpr-toast-text'}, toast.text),
      toast.configId ? h('button', {type: 'button', className: 'dpr-btn-link',
        onClick: () => { setToast(null); openPanel(toast.configId); }}, '查看日志') : null,
      h('button', {type: 'button', className: 'dpr-toast-close', 'aria-label': '关闭提示', onClick: () => setToast(null)}, '×')) : null;

      const toolbar = h('div', {className: 'dpr-toolbar', role: 'toolbar', 'aria-label': '项目运行配置'},
        h('button', {type: 'button', className: 'dpr-toolbar-select', ref: triggerRef,
          title: '选择运行配置', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen,
          onClick: () => setMenuOpen(value => !value)},
        h(ConfigIcon, {kind: selected ? selected.kind : 'command'}),
        h('span', {className: 'dpr-toolbar-name'}, selected ? selected.name : '运行'),
        h(ChevronIcon)),
        h('button', {type: 'button', className: 'dpr-toolbar-btn ' + (activeSelected ? 'dpr-stop' : 'dpr-play'),
          title: !selected ? '没有可运行的配置' : activeSelected ? '停止' : !selectedValid
            ? (selected.command ? '配置有待处理问题，请打开编辑配置' : '配置缺少启动命令，请打开编辑配置') : '运行',
          'aria-label': activeSelected ? '停止运行' : '运行',
          disabled: !selected || !!busy || (!activeSelected && !selectedValid),
          onClick: () => { if (selected) { if (activeSelected) stopConfig(selected.id); else runConfig(selected.id); } }},
        activeSelected ? h(StopIcon) : h(PlayIcon)),
        h('button', {type: 'button', className: 'dpr-toolbar-btn', title: '编辑配置', 'aria-label': '编辑配置', 'aria-haspopup': 'dialog',
          onClick: () => openPanel(selectedId)}, h(DotsIcon)));

      const overlay = h(React.Fragment, null, menuNode, panelNode, toastNode);
      return h(React.Fragment, null,
        toolbar,
        (menuNode || panelNode || toastNode) ? (portalFactory ? h(portalFactory, null, overlay) : overlay) : null);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-dsh-plugin', 'dsh-project-run');
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'dsh-project-run: styles');

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'dsh-project-run',
          order: 40,
        }, ProjectRunTrigger));
      },
    };
  },
});
