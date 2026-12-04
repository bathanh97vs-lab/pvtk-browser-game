# PVTK Browser Game

Bộ khung Node.js để chạy client web PVTK đã giải nén từ APK.

## Trạng thái
- [x] Máy chủ Express và endpoint kiểm tra /health
- [x] Phục vụ tệp tĩnh từ `assets/www`
- [ ] Đưa dữ liệu client game vào `assets/www`
- [ ] Kiểm tra game trên trình duyệt
- [ ] Tích hợp multiplayer thật (di chuyển, chat, tổ đội, chiến đấu)

## Dữ liệu game cần có
Giải nén APK và lấy toàn bộ thư mục `assets/www/`.
Trong đó phải có `assets/www/client/standalone.html`.

Không commit APK gốc (~404 MB) lên GitHub. Dữ liệu game lớn cần phương án lưu trữ/triển khai riêng.

## Chạy local
```bash
npm install
npm start
```
Mở `http://localhost:3000/client/standalone.html`.

## Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Health endpoint: `/health`

Lưu ý: client offline chưa phải game multiplayer. Cần phân tích và tích hợp giao thức mạng riêng.
