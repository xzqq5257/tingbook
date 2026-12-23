/* === js-gate.js · 密码门（全站唯一入口） ===
   【逻辑】口令不再写在前端：输入后 POST /api/gate，由服务端比对 SITE_PASSWORD
          并下发 HttpOnly 签名 Cookie（JS 读不到、改不了）。
          解锁成功在本机 sessionStorage 记时间戳（ting_gate_ts），1 小时后重新弹门。
   【兜底】若 /api/me 不可用（尚未配置环境变量/接口异常），退回本地时间戳判断，
          保证站点不会被自己的密码门锁死。
   assets 静态资源：改后记得升 index.html 的 ?v= 令牌。 */
(function(){
  var KEY = "ting_gate_ts";            // 解锁时间戳(ms)
  var SESSION_MS = 60 * 60 * 1000;     // 1 小时必须重新登录
  var GATE_HTML = '<div class="box">'
    + '<h1>听我读 · 私人空间</h1>'
    + '<p>请输入访问密码</p>'
    + '<input id="gatePwd" type="password" placeholder="密码" autocomplete="off">'
    + '<button id="gateBtn" type="button">进入</button>'
    + '<div class="err" id="gateErr"></div>'
    + '</div>';

  function getGate(){ return document.getElementById("siteGate"); }
  function unlocked(){
    try{
      var ts = parseInt(sessionStorage.getItem(KEY) || "0", 10);
      if(!ts) return false;
      return (Date.now() - ts) < SESSION_MS;
    }catch(e){ return false; }
  }
  function mark(){ try{ sessionStorage.setItem(KEY, String(Date.now())); }catch(e){} }
  function showErr(m){ var e=document.getElementById("gateErr"); if(e) e.textContent=m; }
  function reveal(){
    var g=getGate(); if(g&&g.parentNode) g.parentNode.removeChild(g);
    document.documentElement.style.overflow=""; if(document.body) document.body.style.overflow="";
  }
  function lock(){
    if(!getGate()){
      var d=document.createElement("div"); d.id="siteGate"; d.innerHTML=GATE_HTML;
      document.body.insertBefore(d, document.body.firstChild);
      bind();
    }
    document.documentElement.style.overflow="hidden"; if(document.body) document.body.style.overflow="hidden";
  }
  function logLogin(){
    try{
      fetch('/api/login-log', { method:'POST', credentials:'same-origin', keepalive: true }).catch(function(){});
    }catch(e){}
  }
  function tryUnlock(){
    var i=document.getElementById("gatePwd"); var v=i?i.value:"";
    if(!v) return;
    var btn=document.getElementById("gateBtn");
    if(btn){ btn.disabled=true; btn.textContent="验证中…"; }
    fetch('/api/gate', {
      method:'POST',
      credentials:'same-origin',
      headers:{'content-type':'application/json'},
      body: JSON.stringify({ pwd: v })
    }).then(function(r){
      return r.json().then(function(d){ return {ok:r.ok && d && d.ok, msg:(d && d.error) || ''}; });
    }).then(function(res){
      if(btn){ btn.disabled=false; btn.textContent="进入"; }
      if(res.ok){
        mark(); logLogin(); reveal();
      }else{
        showErr(res.msg || "密码错误，请重试");
        if(i){ i.value=""; i.focus(); }
      }
    }).catch(function(){
      if(btn){ btn.disabled=false; btn.textContent="进入"; }
      showErr("网络异常，请稍后再试");
    });
  }
  function bind(){
    var i=document.getElementById("gatePwd"), b=document.getElementById("gateBtn");
    if(i) i.addEventListener("keydown",function(e){ if(e.key==="Enter") tryUnlock(); });
    if(b) b.addEventListener("click",tryUnlock); if(i) i.focus();
  }

  function boot(){
    // 先问服务端是否已解锁（Cookie 有效期内免密）
    fetch('/api/me', { credentials:'same-origin' })
      .then(function(r){ return r.json(); })
      .then(function(d){
        if(d && d.authed){ mark(); reveal(); return; }
        if(unlocked()){ reveal(); } else { lock(); }
      })
      .catch(function(){
        // 接口不可用：退回本地判断，避免把站点锁死
        if(unlocked()){ reveal(); } else { lock(); }
      });
  }

  boot();
  // 每小时强制重新登录：到期即重新弹出密码门
  setInterval(function(){ if(!unlocked()){ lock(); } }, 30 * 1000);
})();
