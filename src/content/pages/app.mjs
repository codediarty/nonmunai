// 주문 화면(앱) 껍데기: 내용은 JS가 그림
const APP = [
  { path: '/paper/new/', script: 'paper', title: '논문 의뢰하기 | 논문AI', h1: '논문 의뢰하기', description: '맡길 일을 고르고 요청사항을 자유롭게 적은 뒤 받고 싶은 날만 고르면 결제 화면이 바로 열려요. 회원가입 없이 카드, 간편결제, 계좌이체로 결제할 수 있어요.' },
  { path: '/survey/new/', script: 'survey', title: '설문조사 의뢰하기 | 논문AI', h1: '설문조사 의뢰하기', description: '연구 주제를 적고 필요한 작업만 고르면 금액이 바로 나와요. 설문지 작성부터 통계 해석까지 한 화면에서 의뢰할 수 있어요.' },
  { path: '/statistics/new/', script: 'statistics', title: '통계분석 의뢰하기 | 논문AI', h1: '통계분석 의뢰하기', description: '데이터를 올리고 받을 결과 형태만 고르면 금액이 바로 나와요. SPSS를 몰라도 통계표와 해석까지 맡길 수 있어요.' },
  { path: '/checkout/', script: 'checkout', title: '결제 | 논문AI', h1: '주문 확인과 결제', description: '주문 내용과 금액을 확인하고 결제해 주세요.' },
  { path: '/orders/', script: 'orders', title: '주문 조회 | 논문AI', h1: '주문 조회', description: '주문번호와 조회 비밀번호로 진행 상황을 확인하고 결과물을 내려받을 수 있어요.' },
];

export default function app({ T }) {
  const pages = APP.map((a) => ({
    path: a.path, kind: 'app', chrome: 'app', noindex: true, title: a.title, description: a.description, styles: ['app'], scripts: [a.script],
    body: `<div class="app-root" id="app" data-app="${a.script}"><div class="app-loading"><span class="spin spin-dark"></span><span>불러오는 중이에요</span></div></div><noscript><div class="wrap" style="padding:40px 0"><p>이 화면은 자바스크립트가 필요해요. 브라우저 설정에서 자바스크립트를 켜 주세요.</p></div></noscript>`,
  }));
  for (const [path, title] of [['/admin/', '논문AI 운영자 화면'], ['/admin/settings/', '논문AI 운영 설정']]) {
    pages.push({
      path, kind: 'admin', chrome: 'admin', noindex: true, title, description: title, styles: ['admin'], scripts: ['admin'],
      body: `<div class="admin-root" id="admin"><div class="app-loading"><span class="spin spin-dark"></span><span>불러오는 중입니다</span></div></div>`,
    });
  }
  return pages;
}
