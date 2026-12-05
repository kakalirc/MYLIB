/* MY LIB Teacher Login redesign — presentation layer only.
 * Existing teacher routes, data access, permissions and workflows remain authoritative.
 */
(function () {
  'use strict';
  if (window.__libTeacherLoginRedesignLoaded) return;
  window.__libTeacherLoginRedesignLoaded = true;
  const STYLE_ID = 'lib-teacher-login-redesign-styles';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateKey = () => { const d=new Date(); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); };
  function getTeacher() { try { return typeof data!=='undefined' ? data.teachers.find(t=>t.id===currentLinkedId)||null : null; } catch (_) { return null; } }
  const nameOf = t => String(t && t.name || currentUsername || 'Teacher').trim();
  const initials = n => n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase();
  function styles() {
    if(document.getElementById(STYLE_ID)) return;
    const el=document.createElement('style'); el.id=STYLE_ID;
    el.textContent = String.raw`
      body.teacher-redesign-active{background:#f3f5f7;padding:0 0 36px;color:#202832}
      body.teacher-redesign-active #app{min-height:100vh}
      body.teacher-redesign-active .topbar.is-teacher{position:sticky;top:0;z-index:100;display:flex;gap:12px;min-height:66px;padding:10px clamp(14px,2.6vw,34px);margin:0;background:#202832;color:#f8fafc;border:0;border-radius:0;box-shadow:0 5px 18px rgba(15,23,42,.14)}
      body.teacher-redesign-active .topbar.is-teacher img{width:42px;height:42px;object-fit:contain}
      body.teacher-redesign-active .topbar.is-teacher .brand-sub{color:#fff;font-size:19px;font-weight:800}
      body.teacher-redesign-active .topbar.is-teacher .who{color:#d8e0e8;font-size:12px}
      body.teacher-redesign-active .topbar.is-teacher .btn-small{border-color:#56616e;background:#2d3743;color:#fff}
      body.teacher-redesign-active .admin-layout{max-width:1540px;margin:22px auto 0;padding:0 clamp(12px,2vw,26px);gap:22px;align-items:flex-start}
      body.teacher-redesign-active .sidebar-nav{flex:0 0 252px;width:252px;max-height:calc(100vh - 90px);top:78px;padding:12px;background:#202832;border:1px solid #303b47;border-radius:16px;box-shadow:0 8px 26px rgba(25,35,45,.10);scrollbar-color:#536170 #202832}
      body.teacher-redesign-active .sidebar-nav .sidebar-collapse-toggle{background:#2d3743;border-color:#45515e;color:#eaf0f5;border-radius:9px}
      body.teacher-redesign-active .sidebar-nav .sidebar-item{display:flex;align-items:center;min-height:39px;margin:3px 0;padding:9px 11px;border-radius:9px;color:#cbd5df;font-size:13px;line-height:1.35;transition:background .15s,color .15s}
      body.teacher-redesign-active .sidebar-nav .sidebar-item:hover{background:#303d4b;color:#fff}
      body.teacher-redesign-active .sidebar-nav .sidebar-item.active{background:#e7f1e8;color:#245638;font-weight:800;box-shadow:inset 3px 0 #3c8b59}
      body.teacher-redesign-active .sidebar-nav .sidebar-group{margin-top:12px;padding-top:8px;border-top:1px solid #3a4652}
      body.teacher-redesign-active .sidebar-nav .sidebar-group-header{padding:8px 10px;color:#91a0ae;font-size:10px;font-weight:800;letter-spacing:.11em;text-transform:uppercase}
      body.teacher-redesign-active .teacher-nav-brand{display:flex;align-items:center;gap:11px;padding:12px 9px 16px;margin:0 0 10px;border-bottom:1px solid #3a4652}
      body.teacher-redesign-active .teacher-nav-avatar{width:40px;height:40px;display:grid;place-items:center;flex:0 0 40px;border-radius:12px;background:linear-gradient(145deg,#e7f1e8,#b9d8c0);color:#245638;font-weight:900}
      body.teacher-redesign-active .teacher-nav-brand strong{display:block;color:#fff;font-size:14px}
      body.teacher-redesign-active .teacher-nav-brand small{display:block;margin-top:3px;color:#9eacb9;font-size:10px;letter-spacing:.08em;text-transform:uppercase}
      body.teacher-redesign-active .teacher-nav-search{width:100%;margin:0 0 12px;padding:10px 11px;border:1px solid #45515e;border-radius:9px;background:#2a3440;color:#fff;font:13px 'Work Sans',sans-serif;outline:none}
      body.teacher-redesign-active .teacher-nav-search:focus{border-color:#86b895;box-shadow:0 0 0 3px rgba(134,184,149,.15)}
      body.teacher-redesign-active .teacher-mobile-nav-search{display:block;width:calc(100% - 20px);margin:10px;padding:10px 11px;border:1px solid #d6dee6;border-radius:9px;background:#fff;color:#202832;font:13px 'Work Sans',sans-serif;outline:none}
      body.teacher-redesign-active .sidebar-content{min-width:0;padding:0 0 30px}
      body.teacher-redesign-active .teacher-menu-row{display:none}
      body.teacher-redesign-active .sidebar-content .card{border:1px solid #e1e6eb;border-radius:14px;background:#fff;box-shadow:0 3px 12px rgba(26,39,52,.045);padding:clamp(15px,2vw,22px);margin-bottom:14px}
      body.teacher-redesign-active .teacher-home-hello{display:none!important}
      body.teacher-redesign-active .sidebar-content .student-section{border:1px solid #e1e6eb;border-radius:14px;background:#fff;box-shadow:0 3px 12px rgba(26,39,52,.045);padding:clamp(15px,2vw,22px);margin-bottom:14px}
      body.teacher-redesign-active .sidebar-content .stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0 16px}
      body.teacher-redesign-active .sidebar-content .stat-card{border:1px solid #e1e7ec;border-radius:12px;background:#fff;box-shadow:0 3px 10px rgba(26,39,52,.035);padding:14px;cursor:pointer}
      body.teacher-redesign-active .sidebar-content .stat-card .num{color:#245638;font-size:25px;font-weight:800}
      body.teacher-redesign-active .sidebar-content .stat-card .label{color:#687686;font-size:11px;font-weight:700}
      body.teacher-redesign-active .sidebar-content .table-scroll{border:1px solid #e5eaee;border-radius:10px;overflow:auto}
      body.teacher-redesign-active .sidebar-content .empty{border:1px dashed #d3dce3;border-radius:10px;background:#f8fafb;color:#657383;padding:22px;text-align:center}
      body.teacher-redesign-active .sidebar-content h2{font-size:20px;letter-spacing:-.02em;color:#202832}
      body.teacher-redesign-active .sidebar-content h3{color:#283544}
      body.teacher-redesign-active .sidebar-content .hint{color:#687686}
      body.teacher-redesign-active .sidebar-content input:not([type=checkbox]):not([type=radio]),body.teacher-redesign-active .sidebar-content select,body.teacher-redesign-active .sidebar-content textarea{border:1px solid #d6dee6;border-radius:8px;background:#fff;color:#202832;padding:9px 11px}
      body.teacher-redesign-active .sidebar-content input:focus,body.teacher-redesign-active .sidebar-content select:focus,body.teacher-redesign-active .sidebar-content textarea:focus{outline:0;border-color:#5c9a70;box-shadow:0 0 0 3px rgba(76,143,96,.12)}
      body.teacher-redesign-active .sidebar-content .btn-primary{border:1px solid #286b43;background:#286b43;color:#fff;border-radius:8px;font-weight:700}
      body.teacher-redesign-active .sidebar-content .btn-small{border-radius:8px}
      body.teacher-redesign-active .sidebar-content th{background:#f1f5f8;color:#536171;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
      body.teacher-redesign-active .teacher-page-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin:0 0 14px;padding:0 2px 4px}
      body.teacher-redesign-active .teacher-page-heading h1{margin:0;color:#202832;font-size:25px;letter-spacing:-.035em}
      body.teacher-redesign-active .teacher-page-heading p{margin:5px 0 0;color:#687686;font-size:13px}
      body.teacher-redesign-active .teacher-home-hero{position:relative;overflow:hidden;margin:0 0 15px;padding:clamp(18px,3vw,30px);border-radius:16px;background:linear-gradient(115deg,#1f3c31,#285a42 58%,#3d7654);color:#fff;box-shadow:0 10px 24px rgba(31,60,49,.18)}
      body.teacher-redesign-active .teacher-home-hero:after{content:"";position:absolute;width:230px;height:230px;right:-72px;top:-112px;border:1px solid rgba(255,255,255,.15);border-radius:50%;box-shadow:0 0 0 24px rgba(255,255,255,.035),0 0 0 52px rgba(255,255,255,.025)}
      body.teacher-redesign-active .teacher-home-kicker{font-size:10px;font-weight:800;letter-spacing:.15em;text-transform:uppercase;color:#c4dfcb}
      body.teacher-redesign-active .teacher-home-hero h1{position:relative;z-index:1;margin:7px 0 4px;color:#fff;font-size:clamp(24px,3vw,34px);letter-spacing:-.04em}
      body.teacher-redesign-active .teacher-home-hero p{position:relative;z-index:1;margin:0;color:#d9e9de;font-size:13px}
      body.teacher-redesign-active .teacher-home-actions{position:relative;z-index:1;display:flex;gap:8px;flex-wrap:wrap;margin-top:17px}
      body.teacher-redesign-active .teacher-home-actions button{padding:9px 13px;border:1px solid rgba(255,255,255,.34);border-radius:8px;background:rgba(255,255,255,.12);color:#fff;font:700 12px 'Work Sans',sans-serif;cursor:pointer}
      body.teacher-redesign-active .teacher-home-actions button.primary{background:#fff;color:#245638;border-color:#fff}
      body.teacher-redesign-active .teacher-home-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0 0 16px}
      body.teacher-redesign-active .teacher-home-stat{padding:14px 15px;border:1px solid #e1e7ec;border-radius:12px;background:#fff;box-shadow:0 3px 10px rgba(26,39,52,.035)}
      body.teacher-redesign-active .teacher-home-stat b{display:block;color:#202832;font-size:25px;line-height:1.1}
      body.teacher-redesign-active .teacher-home-stat span{display:block;margin-top:5px;color:#687686;font-size:11px;font-weight:700}
      body.teacher-redesign-active .teacher-tip-backdrop{position:fixed;inset:0;z-index:9998;background:rgba(17,25,33,.66);backdrop-filter:blur(4px)}
      body.teacher-redesign-active .teacher-tip-modal{position:fixed;z-index:9999;left:50%;top:50%;transform:translate(-50%,-50%);width:min(590px,calc(100vw - 28px));max-height:calc(100vh - 36px);overflow:auto;padding:24px;border:1px solid #e2e8e4;border-radius:18px;background:#fff;color:#202832;box-shadow:0 24px 80px rgba(0,0,0,.25)}
      body.teacher-redesign-active .teacher-tip-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
      body.teacher-redesign-active .teacher-tip-label{color:#34744b;font-size:10px;font-weight:900;letter-spacing:.14em}
      body.teacher-redesign-active .teacher-tip-close{width:34px;height:34px;border:1px solid #dce4e9;border-radius:50%;background:#fff;color:#526170;font-size:21px;cursor:pointer}
      body.teacher-redesign-active .teacher-tip-modal h2{margin:10px 0;color:#202832;font-size:25px;letter-spacing:-.03em}
      body.teacher-redesign-active .teacher-tip-lead{color:#536273;font-size:14px;line-height:1.6}
      body.teacher-redesign-active .teacher-tip-section{margin-top:15px;padding:14px;border:1px solid #e4eae6;border-radius:12px;background:#f7faf8}
      body.teacher-redesign-active .teacher-tip-section h3{margin:0 0 6px;color:#285a42;font-size:13px}
      body.teacher-redesign-active .teacher-tip-section p,body.teacher-redesign-active .teacher-tip-section li{color:#526170;font-size:13px;line-height:1.55}
      body.teacher-redesign-active .teacher-tip-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}
      body.teacher-redesign-active .teacher-tip-actions button{padding:10px 14px;border:1px solid #d6dee6;border-radius:8px;background:#fff;color:#263442;font-weight:700;cursor:pointer}
      body.teacher-redesign-active .teacher-tip-actions .btn-primary{background:#286b43;color:#fff;border-color:#286b43}
      body.teacher-redesign-active .teacher-bottom-nav{display:none}
      @media(max-width:900px){body.teacher-redesign-active .sidebar-nav{flex-basis:220px;width:220px}}
      @media(max-width:700px){
        body.teacher-redesign-active{padding-bottom:88px}
        body.teacher-redesign-active .topbar.is-teacher{position:relative;gap:8px;padding:9px 12px;min-height:58px;flex-wrap:wrap}
        body.teacher-redesign-active .topbar.is-teacher img{width:34px;height:34px}
        body.teacher-redesign-active .topbar.is-teacher .brand-sub{font-size:16px}
        body.teacher-redesign-active .topbar.is-teacher .who{font-size:10px}
        body.teacher-redesign-active .topbar.is-teacher .spacer{flex:1 1 auto}
        body.teacher-redesign-active .topbar.is-teacher .btn-small{padding:6px 8px;font-size:11px}
        body.teacher-redesign-active .admin-layout{display:block;margin:10px auto 0;padding:0 10px}
        body.teacher-redesign-active .sidebar-nav{display:none}
        body.teacher-redesign-active .sidebar-content{padding:0 0 12px}
        body.teacher-redesign-active .teacher-menu-row{display:flex;align-items:center;gap:8px;margin:0 0 10px}
        body.teacher-redesign-active .teacher-menu-bar{flex:1;min-width:0;display:flex;align-items:center;gap:9px;padding:11px 13px;border:1px solid #dce4e9;border-radius:10px;background:#fff;color:#263442;font-weight:800;box-shadow:0 2px 7px rgba(26,39,52,.04)}
        body.teacher-redesign-active .teacher-menu-bar .burger{color:#286b43}
        body.teacher-redesign-active .teacher-menu-refresh{display:block!important;min-height:40px;background:#fff!important;color:#286b43!important;border-color:#dce4e9!important}
        body.teacher-redesign-active .teacher-home-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        body.teacher-redesign-active .teacher-home-stat{padding:12px}
        body.teacher-redesign-active .teacher-home-stat b{font-size:22px}
        body.teacher-redesign-active .teacher-home-hero{padding:20px 17px}
        body.teacher-redesign-active .teacher-page-heading h1{font-size:22px}
        body.teacher-redesign-active .teacher-bottom-nav{position:fixed;left:0;right:0;bottom:0;z-index:150;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;padding:7px 4px calc(7px + env(safe-area-inset-bottom));background:#202832;border-top:1px solid #394652;box-shadow:0 -6px 22px rgba(20,30,40,.16)}
        body.teacher-redesign-active .teacher-bottom-nav button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-width:0;padding:5px 2px;border:0;background:transparent;color:#b9c5d0;font-size:10px;font-weight:700}
        body.teacher-redesign-active .teacher-bottom-nav button.active{color:#fff}
        body.teacher-redesign-active .teacher-bottom-nav button.active .nav-icon{color:#9dd3aa}
        body.teacher-redesign-active .teacher-bottom-nav .nav-icon{font-size:18px;line-height:1.1}
        body.teacher-redesign-active .mobile-tab-dropdown{max-height:70vh;overflow:auto;border-radius:14px;box-shadow:0 16px 42px rgba(0,0,0,.22)}
        body.teacher-redesign-active .sidebar-content .card{padding:14px;margin-bottom:10px}
        body.teacher-redesign-active .sidebar-content table{min-width:620px}
      }
      @media(min-width:701px) and (max-width:1050px){body.teacher-redesign-active .teacher-home-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
    `;
    document.head.appendChild(el);
  }
  function activeTab() {
    const item=document.querySelector('.sidebar-nav .sidebar-item.active');
    const m=(item&&item.getAttribute('onclick')||'').match(/setTeacherPortalTab\('([^']+)'\)/);
    return m?m[1]:'dashboard';
  }
  function navBrand(sidebar,teacher) {
    if(!sidebar||sidebar.querySelector('#teacher-nav-brand')) return;
    const first=sidebar.querySelector('.sidebar-item'); if(!first) return;
    const brand=document.createElement('div'); brand.id='teacher-nav-brand'; brand.className='teacher-nav-brand';
    brand.innerHTML='<div class="teacher-nav-avatar">'+esc(initials(nameOf(teacher)))+'</div><div><strong>'+esc(nameOf(teacher))+'</strong><small>Teacher workspace</small></div>';
    first.parentNode.insertBefore(brand,first);
    const search=document.createElement('input'); search.type='search'; search.className='teacher-nav-search';
    search.placeholder='Find a menu item…'; search.setAttribute('aria-label','Find a teacher menu item');
    search.addEventListener('input',()=>filterNav(sidebar,search.value)); brand.insertAdjacentElement('afterend',search);
  }
  function filterNav(sidebar,query) {
    const q=String(query||'').trim().toLowerCase();
    sidebar.querySelectorAll('.sidebar-item').forEach(item=>{item.style.display=!q||item.textContent.toLowerCase().includes(q)?'':'none';});
    sidebar.querySelectorAll('.sidebar-group').forEach(group=>{
      const visible=Array.from(group.querySelectorAll('.sidebar-item')).some(item=>item.style.display!=='none');
      group.style.display=!q||visible?'':'none';
      if(q&&visible){const header=group.querySelector('.sidebar-group-header');if(header)header.style.display='';}
    });
  }
  window.libTeacherFilterNav=filterNav;
  function mobileNavSearch() {
    const dropdown=document.querySelector('#app .mobile-tab-dropdown');
    if(!dropdown||dropdown.querySelector('#teacher-mobile-nav-search'))return;
    const input=document.createElement('input');
    input.id='teacher-mobile-nav-search';input.type='search';input.className='teacher-mobile-nav-search';
    input.placeholder='Search menu…';input.setAttribute('aria-label','Search teacher menu');
    input.addEventListener('input',()=>{
      const q=input.value.trim().toLowerCase();
      dropdown.querySelectorAll('.mobile-tab-item').forEach(item=>{item.style.display=!q||item.textContent.toLowerCase().includes(q)?'':'none';});
      const labels=Array.from(dropdown.querySelectorAll('.mobile-group-label'));
      labels.forEach(label=>{
        let node=label.nextElementSibling,visible=false;
        while(node&&!node.classList.contains('mobile-group-label')){
          if(node.classList.contains('mobile-tab-item')&&node.style.display!=='none')visible=true;
          node=node.nextElementSibling;
        }
        label.style.display=!q||visible?'':'none';
      });
    });
    dropdown.prepend(input);
  }
  function statsFor(teacher) {
    try {
      const id=teacher.id, today=typeof todayStr!=='undefined'?todayStr:dateKey();
      const classes=typeof scheduledClasses!=='undefined'?scheduledClasses.filter(x=>x.teacherId===id&&x.date===today&&x.status!=='Cancelled'):[];
      const sessions=typeof data!=='undefined'?data.sessions.filter(x=>x.teacherId===id&&x.date===today):[];
      const students=typeof studentsForTeacher==='function'?studentsForTeacher(id).filter(x=>!x.archived).length:0;
      const homework=typeof homeworkData!=='undefined'?homeworkData.filter(x=>x.teacherId===id&&x.status==='submitted').length:0;
      return {classes:classes.length,marked:sessions.length,students,homework};
    } catch(_){return {classes:0,marked:0,students:0,homework:0};}
  }
  function homeHero(content,teacher) {
    if(!content||content.querySelector('#teacher-home-hero')) return;
    const s=statsFor(teacher),h=new Date().getHours(),g=h<12?'Good morning':h<17?'Good afternoon':'Good evening';
    const hero=document.createElement('section'); hero.id='teacher-home-hero'; hero.className='teacher-home-hero';
    hero.innerHTML='<div class="teacher-home-kicker">LIB Education · Teacher workspace</div><h1>'+g+', '+esc(nameOf(teacher).split(/\s+/)[0])+'.</h1><p>Your teaching day, students and next actions — all in one place.</p><div class="teacher-home-actions"><button class="primary" onclick="setTeacherPortalTab(&#39;attendance&#39;)">✓ Mark attendance</button><button onclick="setTeacherPortalTab(&#39;schedule&#39;)">▦ View class schedule</button><button onclick="setTeacherPortalTab(&#39;homework&#39;)">✎ Homework review'+(s.homework?' ('+s.homework+')':'')+'</button></div>';
    const stats=document.createElement('div'); stats.className='teacher-home-stats';
    stats.innerHTML=[[s.classes,"Today's classes"],[s.marked,'Attendance entries today'],[s.homework,'Homework to review'],[s.students,'Active students']].map(([v,l])=>'<div class="teacher-home-stat"><b>'+esc(v)+'</b><span>'+esc(l)+'</span></div>').join('');
    const menu=content.querySelector('.teacher-menu-row'),card=content.querySelector('.card');
    if(menu&&menu.parentNode===content)menu.insertAdjacentElement('afterend',hero);else if(card)card.insertAdjacentElement('beforebegin',hero);else content.prepend(hero);
    hero.insertAdjacentElement('afterend',stats);
  }
  const descriptions={pendingactions:'Work through the items that need your attention first.',attendance:'Record each class accurately and keep attendance up to date.',schedule:'See your teaching timetable and manage upcoming classes.',myfrequency:'Review your recurring weekly pattern and upcoming classes.',frequency:'Maintain the weekly class frequency for your assigned students.',report:'Review your recorded classes and attendance history.',availability:'Manage your teaching availability and leave.',students:'Find your students and review their learning relationships.',studentworkspace:'A focused student-and-subject view for planning the next action.',studyplans:'Plan topics, monitor progress and prepare the next learning steps.',homework:'Assign work and review student submissions.',questionbank:'Review questions, use past papers and build practice papers.',research:'Prepare lessons, review student insights and manage learning resources.',knowledgearena:'Explore learning activities and knowledge challenges.',demoanalysis:'Review your demo activity and conversion insights.',classdelivery:'Review class delivery and operational patterns.',teacherperformance:'Review your teaching performance insights.',appraisalframework:'Understand your appraisal framework and expectations.',profile:'Keep your personal and account details up to date.',starteacher:'Track your monthly progress, achievements and teaching habits.'};
  function pageHeading(content,tab) {
    if(!content||content.querySelector('#teacher-page-heading')||tab==='dashboard') return;
    const active=document.querySelector('.sidebar-nav .sidebar-item.active');
    const label=active?active.textContent.replace(/\(\d+\)/g,'').trim():(tab==='pendingactions'?'Pending Action Items':'Teacher workspace');
    const head=document.createElement('section'); head.id='teacher-page-heading'; head.className='teacher-page-heading';
    head.innerHTML='<div><h1>'+esc(label)+'</h1><p>'+esc(descriptions[tab]||'Your LIB Education teaching workspace.')+'</p></div>';
    const menu=content.querySelector('.teacher-menu-row'),card=content.querySelector('.card');
    if(menu&&menu.parentNode===content)menu.insertAdjacentElement('afterend',head);else if(card)card.insertAdjacentElement('beforebegin',head);else content.prepend(head);
  }
  function apply() {
    const top=document.querySelector('#app .topbar.is-teacher'),isTeacher=!!top;
    document.body.classList.toggle('teacher-redesign-active',isTeacher);
    if(!isTeacher){const w=document.getElementById('teacher-daily-welcome');if(w)w.remove();return;}
    const teacher=getTeacher(),sidebar=document.querySelector('#app .sidebar-nav'),content=document.querySelector('#app .sidebar-content');
    if(!teacher||!content)return;
    navBrand(sidebar,teacher);
    mobileNavSearch();
    const tab=activeTab();
    if(tab==='dashboard')homeHero(content,teacher);else pageHeading(content,tab);
  }
  function start() {
    styles();apply();
    const app=document.getElementById('app');if(!app||window.__libTeacherLoginRedesignObserver)return;
    let queued=false;
    const observer=new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;apply();});});
    observer.observe(app,{childList:true,subtree:true});window.__libTeacherLoginRedesignObserver=observer;
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
