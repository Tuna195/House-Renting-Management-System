const fs = require('node:fs');
const path = require('node:path');
const sharp = require('/Users/vuquangthang/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');

const out = __dirname;
const c = { ink: '#172C49', muted: '#586D83', line: '#98AEC5', blue: '#2563EB', teal: '#087E8B' };
const parts = [];
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function rect(x,y,w,h,fill,stroke='#D7E1EC',r=18,dash=false) {
  parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2" ${dash?'stroke-dasharray="9 7"':''}/>`);
}
function text(x,y,s,size=23,fill=c.ink,weight=400) {
  parts.push(`<text x="${x}" y="${y}" fill="${fill}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}">${esc(s)}</text>`);
}
function arrow(d,color=c.blue) {
  parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" marker-end="url(#${color===c.blue?'blue':'teal'})"/>`);
}

parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1280" viewBox="0 0 2000 1280"><defs><marker id="blue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${c.blue}"/></marker><marker id="teal" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${c.teal}"/></marker></defs><rect width="2000" height="1280" fill="#F5F8FC"/>`);
text(65,76,'KIẾN TRÚC BACKEND',48,c.ink,700);
text(65,117,'Hệ thống quản lý nhà cho thuê  /  Phác thảo theo mã nguồn hiện tại',25,c.muted);
rect(1600,49,335,55,'#E7EEF9','#E7EEF9',27);
text(1622,84,'Node.js · Express 5 · TypeScript',20,c.blue,700);

rect(65,260,315,224,'#FFFFFF');
text(91,304,'ỨNG DỤNG WEB',20,c.muted,700);
text(91,350,'React + Vite',30,c.ink,700);
text(91,391,'Gọi REST API',23);
text(91,427,'Nhận phản hồi JSON',23);
text(91,461,'Bearer token khi cần',21,c.muted);
arrow('M 380 305 L 470 305');
text(388,285,'HTTP',17,c.blue,700);

rect(445,180,1110,910,'#FFFFFF','#B6C9E1',24);
text(475,223,'MỘT ỨNG DỤNG BACKEND · CHIA THEO MODULE',24,c.blue,700);
text(475,253,'Khởi động: index.ts → app.ts',20,c.muted);

rect(475,277,1050,95,'#EDF4FF','#C8DAF6');
text(500,314,'01  MIDDLEWARE CHUNG',21,c.blue,700);
text(500,350,'Helmet  •  CORS  •  express.json (giới hạn 1 MB)',24);
arrow('M 1000 372 L 1000 405');

rect(475,407,1050,80,'#EDF4FF','#C8DAF6');
text(500,441,'02  BỘ ĐỊNH TUYẾN /api',21,c.blue,700);
text(500,472,'routes.ts phân phối yêu cầu   ·   GET /health trả trạng thái',22);

arrow('M 1000 487 L 1000 509 L 805 509 L 805 534');
arrow('M 1000 509 L 1355 509 L 1355 534');

rect(475,537,660,306,'#F7FAFF','#C8DAF6');
text(500,573,'03A  CÁC MODULE THEO TẦNG',21,c.blue,700);
text(500,608,'Auth  ·  Buildings  ·  Rooms  ·  Tenants',24,c.ink,700);
rect(498,628,614,51,'#FFFFFF','#D7E1EC',10);
text(516,662,'Routes → JWT / vai trò* → Zod khi cần',22);
arrow('M 805 679 L 805 696');
rect(498,699,614,51,'#FFFFFF','#D7E1EC',10);
text(516,733,'Controllers: nhận request, trả response',22);
arrow('M 805 750 L 805 767');
rect(498,770,614,51,'#EAF7F3','#BFE0D7',10);
text(516,804,'Services: nghiệp vụ + quyền sở hữu dữ liệu',21,c.teal,700);

rect(1175,537,350,306,'#EDF9F7','#BFE0D7');
text(1198,573,'03B  CHỈ SỐ ĐIỆN NƯỚC',20,c.teal,700);
text(1198,608,'/meter-readings',25,c.ink,700);
text(1198,648,'JWT + vai trò LANDLORD',21);
text(1198,685,'Zod + kiểm tra ownerId',21);
text(1198,727,'Logic đặt ngay trong route',21,c.teal,700);
text(1198,766,'GET danh sách theo kỳ',21);
text(1198,803,'PUT /bulk · transaction',21);

arrow('M 805 843 L 805 880',c.teal);
arrow('M 1355 843 L 1355 880',c.teal);
rect(475,883,1050,91,'#EAF7F3','#BFE0D7');
text(500,919,'04  PRISMA ORM',22,c.teal,700);
text(500,953,'lib/prisma.ts · một PrismaClient dùng chung · truy vấn và transaction',23);
arrow('M 1525 927 L 1615 927',c.teal);
text(1540,904,'SQL',18,c.teal,700);

rect(475,1001,1050,60,'#FFF5EE','#EDD7C8',12);
text(497,1039,'Lỗi → errorHandler → JSON { code, message, details }   ·   Không có route → 404',21,'#985522');

rect(1618,794,317,229,'#FFFFFF','#97CDBF');
text(1642,838,'POSTGRESQL',26,c.teal,700);
text(1642,875,'Neon theo cấu hình dự án',20,c.muted);
text(1642,916,'User · Building · Room',21);
text(1642,951,'Tenant · MeterReading',21);
text(1642,986,'Contract · Invoice · …',21);

rect(1618,277,317,165,'#FFFFFF','#D7E1EC');
text(1640,316,'QUYỀN TRUY CẬP',20,c.muted,700);
text(1640,355,'JWT: xác thực người dùng',20);
text(1640,389,'Role: phân quyền API',20);
text(1640,423,'ownerId: giới hạn dữ liệu',20);

rect(1618,481,317,245,'#FAFBFE','#AEBFD3',18,true);
text(1640,521,'BILLING · HÀM THUẦN',20,c.muted,700);
text(1640,562,'Có hàm tính tiêu thụ,',22);
text(1640,594,'điện giá cố định, tổng tiền.',22);
text(1640,637,'Một số hàm còn TODO.',21,c.muted);
text(1640,671,'Chưa có API hóa đơn;',21,c.muted);
text(1640,703,'chưa nối vào luồng này.',21,c.muted);

text(66,553,'ĐỌC SƠ ĐỒ',19,c.muted,700);
text(66,590,'Mũi tên: luồng gọi',21,c.muted);
text(66,624,'Các tầng nằm trong',21,c.muted);
text(66,656,'cùng backend Express.',21,c.muted);
text(66,718,'* /auth/login và',21,c.muted);
text(66,750,'/auth/register công khai;',21,c.muted);
text(66,782,'/auth/me cần JWT.',21,c.muted);
text(66,829,'Module quản lý yêu cầu',21,c.muted);
text(66,861,'vai trò LANDLORD.',21,c.muted);

rect(65,1121,1870,100,'#FFFFFF','#B9C6D5',18,true);
text(90,1160,'API DỰ KIẾN · CHƯA GẮN VÀO ROUTER',21,c.muted,700);
text(90,1197,'Services  •  Contracts  •  Invoices  •  Maintenance  •  Portal  •  Payments / VietQR  •  Push',24);
text(65,1255,'Nguồn: backend/src/{app.ts, routes.ts, modules/, middlewares/, lib/prisma.ts} và backend/prisma/schema.prisma',19,c.muted);
arrow('M 380 305 L 470 305');
parts.push('</svg>');
const svg = parts.join('\n');
fs.writeFileSync(path.join(out,'kien-truc-backend.svg'),svg);
sharp(Buffer.from(svg)).resize(2600).png().toFile(path.join(out,'kien-truc-backend.png')).then(() => console.log('Created SVG and PNG architecture diagram.'));
