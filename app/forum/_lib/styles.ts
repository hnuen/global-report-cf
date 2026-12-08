/**
 * Forum styles, scoped under .fm so they can't leak into the news pages or
 * the admin console (which shows the staff queue). Same type and colours as
 * the rest of sanctionnews.com: Playfair Display headings, IBM Plex Sans
 * text, black ink and one red accent.
 */
const INK = "#111111";
const ACCENT = "#cc0000";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";
const SOFT = "#f9fafb";

export const FORUM_CSS = `
.fm{color:${INK};font-family:"IBM Plex Sans",sans-serif;font-size:15px;line-height:1.5}
.fm *{box-sizing:border-box}
.fm a{color:inherit}
.fm-wrap{max-width:1040px;margin:0 auto;padding:0 18px 64px}
.fm-bar{border-bottom:1px solid ${RULE};background:#fff;position:sticky;top:0;z-index:20}
.fm-bar-inner{max-width:1040px;margin:0 auto;padding:0 18px;display:flex;align-items:center;gap:6px;min-height:50px;overflow-x:auto;scrollbar-width:none}
.fm-bar-inner::-webkit-scrollbar{display:none}
.fm-brand{font-family:"Playfair Display",serif;font-weight:900;font-size:20px;text-decoration:none;margin-right:10px;white-space:nowrap}
.fm-brand small{font-family:"IBM Plex Mono",monospace;font-weight:500;font-size:10px;letter-spacing:.12em;color:${ACCENT};margin-left:6px;vertical-align:middle}
.fm-nav{display:flex;gap:2px;align-items:center;flex:1}
.fm-nav a{white-space:nowrap;text-decoration:none;font-size:14px;color:#374151;padding:6px 10px;border-radius:6px;display:inline-flex;align-items:center;gap:6px}
.fm-nav a:hover{background:#f3f4f6;color:${INK}}
.fm-nav a[aria-current=page]{color:${ACCENT};font-weight:600}
.fm-nav-right{display:flex;gap:6px;align-items:center;margin-left:auto}
.fm-count{display:inline-block;min-width:18px;padding:0 5px;border-radius:999px;background:${ACCENT};color:#fff;font-size:11px;font-weight:600;line-height:18px;text-align:center}
.fm-count.quiet{background:#e5e7eb;color:#374151}
.fm-banner{max-width:1040px;margin:14px auto 0;padding:10px 14px;border-radius:6px;font-size:14px;line-height:1.45;border:1px solid #fde68a;background:#fffbeb}
.fm-banner.info{border-color:#bfdbfe;background:#eff6ff}
.fm-banner.bad{border-color:#fecaca;background:#fef2f2}
.fm-banner-wrap{padding:0 18px}
.fm h1{font-family:"Playfair Display",serif;font-weight:900;font-size:30px;line-height:1.15;margin:26px 0 6px;letter-spacing:-.01em}
.fm h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:${MUTED};margin:28px 0 8px;font-weight:600}
.fm h3{font-size:17px;margin:0 0 6px}
.fm-lede{color:${MUTED};margin:0 0 16px;max-width:720px}
.fm-crumbs{font-size:13px;color:${MUTED};margin-top:22px}
.fm-crumbs a{text-decoration:none;color:${MUTED}}
.fm-crumbs a:hover{color:${ACCENT}}
.fm-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.fm-head h1{margin-bottom:4px}
.fm-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.fm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 16px;border-radius:5px;border:1px solid ${ACCENT};background:${ACCENT};color:#fff!important;font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none;white-space:nowrap;min-height:38px}
.fm-btn:hover{background:#aa0000;border-color:#aa0000}
.fm-btn:disabled{opacity:.5;cursor:default}
.fm-btn.quiet{background:#fff;color:${INK}!important;border-color:#d1d5db}
.fm-btn.quiet:hover{background:#f9fafb;border-color:#9ca3af}
.fm-btn.danger{background:#fff;color:#b91c1c!important;border-color:#fca5a5}
.fm-btn.danger:hover{background:#fef2f2}
.fm-btn.small{padding:4px 10px;font-size:13px;min-height:30px;font-weight:500}
.fm-link{background:none;border:0;padding:0;font:inherit;color:${MUTED};cursor:pointer;text-decoration:none;font-size:13px}
.fm-link:hover{color:${ACCENT};text-decoration:underline}
.fm-link:disabled{opacity:.5;cursor:default;text-decoration:none}
.fm-muted{color:${MUTED}}
.fm-small{font-size:13px}
.fm-card{border:1px solid ${RULE};border-radius:8px;background:#fff;padding:18px 20px}
.fm-card + .fm-card{margin-top:14px}
.fm-empty{color:${MUTED};padding:28px 0;text-align:center}
.fm-msg{border-radius:6px;padding:9px 12px;font-size:14px;margin:10px 0;border:1px solid #bbf7d0;background:#f0fdf4}
.fm-msg.bad{border-color:#fecaca;background:#fef2f2}
.fm-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:32px;align-items:start}
.fm-side .fm-card{padding:14px 16px}
.fm-group{border-top:2px solid ${INK};margin-top:22px}
.fm-group > h2{margin:10px 0 4px}
.fm-cat{display:grid;grid-template-columns:minmax(0,1fr) 90px 190px;gap:14px;padding:13px 0;border-bottom:1px solid ${RULE};align-items:center}
.fm-cat a.fm-cat-name{font-weight:600;font-size:16px;text-decoration:none}
.fm-cat a.fm-cat-name:hover{color:${ACCENT}}
.fm-cat p{margin:2px 0 0;color:${MUTED};font-size:13.5px}
.fm-cat-stat{font-size:13px;color:${MUTED};text-align:right;white-space:nowrap}
.fm-cat-last{font-size:13px;min-width:0}
.fm-cat-last a{text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fm-cat-last a:hover{color:${ACCENT}}
.fm-lock{font-size:11px;color:${MUTED};border:1px solid ${RULE};border-radius:999px;padding:0 7px;margin-left:6px;font-weight:500;vertical-align:middle}
.fm-topics{list-style:none;margin:0;padding:0;border-top:1px solid ${RULE}}
.fm-topic{display:grid;grid-template-columns:minmax(0,1fr) 70px 70px 150px;gap:12px;padding:12px 0;border-bottom:1px solid ${RULE};align-items:center}
.fm-topic-title{font-weight:600;text-decoration:none;font-size:15.5px;line-height:1.35}
.fm-topic-title:hover{color:${ACCENT}}
.fm-topic-meta{font-size:12.5px;color:${MUTED};margin-top:3px}
.fm-topic-meta a{text-decoration:none}
.fm-topic-num{font-size:13px;color:${MUTED};text-align:right}
.fm-topic-num strong{display:block;color:${INK};font-size:15px}
.fm-topic-last{font-size:12.5px;color:${MUTED};text-align:right}
.fm-topic.hidden .fm-topic-title{color:${MUTED};text-decoration:line-through}
.fm-flag{display:inline-block;font-family:"IBM Plex Sans",sans-serif;font-size:11px;font-weight:600;letter-spacing:0;line-height:1.6;padding:1px 7px;border-radius:999px;margin-right:6px;vertical-align:middle;background:#f3f4f6;color:#374151}
.fm-flag.pin{background:#fef3c7;color:#92400e}
.fm-flag.answered{background:#dcfce7;color:#166534}
.fm-flag.locked{background:#e5e7eb;color:#374151}
.fm-flag.removed{background:#fee2e2;color:#991b1b}
.fm-av{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;color:#fff;font-weight:600;flex:none;font-family:"IBM Plex Sans",sans-serif;text-transform:uppercase}
.fm-author{display:inline-flex;align-items:center;gap:8px;min-width:0}
.fm-author a{font-weight:600;text-decoration:none}
.fm-author a:hover{color:${ACCENT}}
.fm-rank{font-size:11px;padding:1px 7px;border-radius:999px;background:#f3f4f6;color:#4b5563;white-space:nowrap}
.fm-rank.r2{background:#e0f2fe;color:#075985}
.fm-rank.r3{background:#ede9fe;color:#5b21b6}
.fm-role{font-size:11px;padding:1px 7px;border-radius:999px;background:${ACCENT};color:#fff;white-space:nowrap}
.fm-verified{font-size:11px;padding:1px 7px;border-radius:999px;background:#dcfce7;color:#166534;white-space:nowrap}
.fm-post{display:grid;grid-template-columns:44px minmax(0,1fr);gap:14px;padding:18px 0;border-top:1px solid ${RULE}}
.fm-post.answer{background:linear-gradient(90deg,#f0fdf4,#fff 60%);border-left:3px solid #16a34a;padding-left:10px;margin-left:-13px}
.fm-post-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:13px}
.fm-post-head .fm-muted a{text-decoration:none}
.fm-post-body{margin-top:8px;overflow-wrap:anywhere}
.fm-post-foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:10px}
.fm-react{display:inline-flex;align-items:center;gap:5px;border:1px solid ${RULE};background:#fff;border-radius:999px;padding:3px 10px;font:inherit;font-size:12.5px;cursor:pointer;color:#374151}
.fm-react[aria-pressed=true]{border-color:#86efac;background:#f0fdf4;color:#166534}
.fm-react:disabled{cursor:default}
.fm-react:hover:not(:disabled){border-color:#9ca3af}
.fm-placeholder{color:${MUTED};font-style:italic;margin-top:8px}
.fm-note{font-size:13px;border-radius:5px;padding:6px 10px;margin-top:8px;background:#fef2f2;color:#991b1b}
.fm-note.warn{background:#fffbeb;color:#92400e}
.fm-answerbox{border:1px solid #bbf7d0;background:#f0fdf4;border-radius:8px;padding:12px 16px;margin:6px 0 4px;font-size:14px}
.fm-answerbox a{font-weight:600}
.fm-md p{margin:0 0 10px}
.fm-md p:last-child{margin-bottom:0}
.fm-md blockquote{margin:0 0 10px;padding:4px 0 4px 12px;border-left:3px solid #d1d5db;color:#4b5563}
.fm-md ul,.fm-md ol{margin:0 0 10px;padding-left:22px}
.fm-md code{font-family:"IBM Plex Mono",monospace;font-size:.88em;background:#f3f4f6;padding:1px 5px;border-radius:4px}
.fm-md pre{font-family:"IBM Plex Mono",monospace;font-size:13px;background:#f3f4f6;padding:10px 12px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;margin:0 0 10px}
.fm-md a{color:${ACCENT};text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
.fm-md a.fm-mention{text-decoration:none;font-weight:600}
.fm-field{display:grid;gap:6px;font-size:14px;font-weight:500;margin:14px 0 0}
.fm-field small{font-weight:400;color:${MUTED}}
.fm input[type=text],.fm input[type=search],.fm input[type=number],.fm input[type=email],.fm select,.fm textarea{font:inherit;font-size:15px;font-weight:400;border:1px solid #d1d5db;border-radius:5px;padding:9px 11px;background:#fff;color:${INK};width:100%}
.fm textarea{min-height:140px;resize:vertical;line-height:1.5}
.fm input:focus,.fm select:focus,.fm textarea:focus{outline:2px solid #fecaca;border-color:${ACCENT}}
.fm-check{display:flex;gap:9px;align-items:flex-start;font-size:14px;cursor:pointer;margin:12px 0 0;font-weight:400}
.fm-check input{margin-top:3px}
.fm-composer{border:1px solid #d1d5db;border-radius:8px;background:#fff}
.fm-composer textarea{border:0;border-radius:0 0 8px 8px;min-height:150px}
.fm-composer textarea:focus{outline:none}
.fm-composer:focus-within{border-color:${ACCENT};box-shadow:0 0 0 2px #fee2e2}
.fm-composer-tabs{display:flex;gap:2px;border-bottom:1px solid ${RULE};padding:4px 6px 0;align-items:flex-end}
.fm-composer-tabs button{border:0;background:none;font:inherit;font-size:13px;padding:6px 10px;cursor:pointer;color:${MUTED};border-bottom:2px solid transparent}
.fm-composer-tabs button[aria-selected=true]{color:${INK};border-bottom-color:${ACCENT};font-weight:600}
.fm-composer-tabs span{margin-left:auto;font-size:12px;color:${MUTED};padding:6px 4px}
.fm-preview{padding:12px;min-height:150px}
.fm-help{font-size:12px;color:${MUTED};margin:6px 2px 0}
.fm-help code{font-family:"IBM Plex Mono",monospace;background:#f3f4f6;padding:0 4px;border-radius:3px}
.fm-replying{display:flex;justify-content:space-between;align-items:center;font-size:13px;background:${SOFT};border:1px solid ${RULE};border-radius:6px;padding:6px 10px;margin-bottom:8px}
.fm-pager{display:flex;gap:6px;justify-content:center;align-items:center;margin:22px 0 4px;flex-wrap:wrap}
.fm-pager a,.fm-pager span{min-width:34px;text-align:center;padding:5px 9px;border:1px solid ${RULE};border-radius:5px;text-decoration:none;font-size:13.5px}
.fm-pager span[aria-current]{background:${INK};color:#fff;border-color:${INK}}
.fm-tabs{display:flex;gap:4px;border-bottom:1px solid ${RULE};margin:12px 0 0;overflow-x:auto}
.fm-tabs a,.fm-tabs button{border:0;background:none;font:inherit;font-size:14px;padding:9px 12px;text-decoration:none;cursor:pointer;color:${MUTED};border-bottom:2px solid transparent;white-space:nowrap}
.fm-tabs [aria-selected=true]{color:${INK};font-weight:600;border-bottom-color:${ACCENT}}
.fm-list{list-style:none;margin:0;padding:0}
.fm-list > li{border-bottom:1px solid ${RULE};padding:12px 0}
.fm-convo{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:12px;align-items:center;text-decoration:none}
.fm-convo:hover .fm-convo-name{color:${ACCENT}}
.fm-convo-name{font-weight:600}
.fm-convo-preview{color:${MUTED};font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fm-unread .fm-convo-name::after,.fm-unread .fm-notif-text::after{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:${ACCENT};margin-left:8px;vertical-align:1px}
.fm-thread{display:flex;flex-direction:column;gap:10px;padding:12px 0;min-height:200px}
.fm-bubble{max-width:78%;padding:9px 13px;border-radius:14px;background:#f3f4f6;align-self:flex-start;overflow-wrap:anywhere}
.fm-bubble.mine{align-self:flex-end;background:#fee2e2}
.fm-bubble-meta{font-size:11.5px;color:${MUTED};margin-top:3px;display:flex;gap:10px;justify-content:space-between}
.fm-notif{display:flex;gap:12px;align-items:flex-start}
.fm-notif-icon{width:30px;height:30px;border-radius:50%;background:#f3f4f6;display:inline-flex;align-items:center;justify-content:center;font-size:14px;flex:none}
.fm-notif-text a{text-decoration:none}
.fm-notif-text a:hover{color:${ACCENT}}
.fm-board{width:100%;border-collapse:collapse;font-size:14.5px}
.fm-board th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:${MUTED};font-weight:600;padding:8px 6px;border-bottom:2px solid ${INK}}
.fm-board td{padding:10px 6px;border-bottom:1px solid ${RULE};vertical-align:middle}
.fm-board td.num{text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
.fm-board tr.you td{background:#fffbeb}
.fm-profile{display:grid;grid-template-columns:96px minmax(0,1fr);gap:20px;align-items:start;margin-top:24px}
.fm-profile h1{margin:0 0 6px}
.fm-badges{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0;padding:0;list-style:none}
.fm-badges li{border:1px solid ${RULE};border-radius:6px;padding:5px 10px;font-size:13px;background:#fff}
.fm-badges li small{display:block;color:${MUTED};font-size:11.5px}
.fm-stats{display:flex;flex-wrap:wrap;gap:22px;margin:14px 0 0}
.fm-stats div{font-size:13px;color:${MUTED}}
.fm-stats strong{display:block;color:${INK};font-size:19px;font-family:"Playfair Display",serif}
.fm-modal-back{position:fixed;inset:0;background:rgba(17,17,17,.45);display:flex;align-items:center;justify-content:center;padding:16px;z-index:100}
.fm-modal{background:#fff;border-radius:10px;max-width:520px;width:100%;padding:20px 22px;box-shadow:0 20px 50px rgba(0,0,0,.25);max-height:90vh;overflow:auto}
.fm-modal h3{font-family:"Playfair Display",serif;font-size:21px;margin:0 0 8px}
.fm-radio{display:flex;gap:9px;align-items:flex-start;padding:7px 0;font-size:14px;cursor:pointer}
.fm-radio input{margin-top:4px}
.fm-staff{border:1px dashed #fca5a5;background:#fffafa;border-radius:8px;padding:12px 14px;margin-top:16px}
.fm-staff h3{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#991b1b;margin:0 0 8px}
.fm-rules{max-width:760px}
.fm-rules ol{padding-left:20px}
.fm-rules li{margin:0 0 10px}
.fm-q-item{border:1px solid ${RULE};border-radius:8px;padding:14px 16px;margin-bottom:12px;background:#fff}
.fm-q-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:baseline}
.fm-q-content{margin:10px 0;padding:10px 12px;border-radius:6px;background:${SOFT};border:1px solid ${RULE};max-height:280px;overflow:auto}
.fm-q-reports{list-style:none;margin:8px 0;padding:0;font-size:13.5px}
.fm-q-reports li{padding:4px 0;border-top:1px dashed ${RULE}}
.fm-q-context{font-size:13px;color:${MUTED};margin:0 0 6px}
.fm-q-context.reported{color:${INK};background:#fef2f2;border-radius:4px;padding:4px 6px}
.fm-log{width:100%;border-collapse:collapse;font-size:13px}
.fm-log td,.fm-log th{padding:7px 6px;border-bottom:1px solid ${RULE};text-align:left;vertical-align:top}
.fm-log th{font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED}}
.fm-spin{display:inline-block;width:16px;height:16px;border:2px solid #e5e7eb;border-top-color:${ACCENT};border-radius:50%;animation:fmspin .8s linear infinite;vertical-align:-3px}
@keyframes fmspin{to{transform:rotate(360deg)}}
@media (max-width:860px){
  .fm-layout{grid-template-columns:1fr}
  .fm-side{order:2}
  .fm-cat{grid-template-columns:minmax(0,1fr) 80px}
  .fm-cat-last{display:none}
}
@media (max-width:620px){
  .fm{font-size:15px}
  .fm-bar{position:static}
  .fm-bar-inner{flex-wrap:wrap;padding:6px 10px;gap:0;overflow:visible}
  .fm-brand{font-size:18px;margin-right:4px}
  .fm-nav{flex-wrap:wrap;gap:0}
  .fm-nav a{padding:6px 7px;font-size:13.5px}
  .fm-nav-right{margin-left:0}
  .fm h1{font-size:25px}
  .fm-wrap{padding:0 14px 56px}
  .fm-topic{grid-template-columns:minmax(0,1fr) 56px}
  .fm-topic-views,.fm-topic-last{display:none}
  .fm-post{grid-template-columns:34px minmax(0,1fr);gap:10px}
  .fm-post.answer{margin-left:-9px;padding-left:6px}
  .fm-profile{grid-template-columns:64px minmax(0,1fr);gap:14px}
  .fm-bubble{max-width:90%}
  .fm-card{padding:14px}
}
`;
