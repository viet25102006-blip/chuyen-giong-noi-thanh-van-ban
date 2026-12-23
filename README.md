# Vở Nói

Web học tập tiếng Việt: nghe tài liệu bằng giọng đọc tự nhiên, tóm tắt, thi thử và hỏi trợ lý AI riêng. Dùng được trên điện thoại và máy tính.

| Mục | Làm được gì |
|---|---|
| Đọc | Chuyển văn bản thành giọng nói, chỉnh giọng, tốc độ và cao độ, tô sáng câu đang đọc, chạm vào câu để nhảy tới, tải MP3, nói để gõ |
| Tài liệu | Nhận PDF, DOC, DOCX, PPTX, TXT, ảnh, PDF scan, link YouTube có phụ đề. “Dạy trợ lý” biến tài liệu thành kỹ năng, xem và sửa được |
| Tóm tắt | Ý chính, đề cương ôn tập hoặc hỏi – đáp, 3 mức độ dài |
| Thi thử | Tải file đề gốc và file đáp án để làm bài có đồng hồ và được chấm điểm. Có thể tạo đề mới tương tự, soạn đề từ tài liệu, làm lại câu sai |
| Trợ lý | Trả lời dựa trên tài liệu và kỹ năng bạn chọn |

Người tạo: **Vizt OT2D25**

## Đưa lên mạng để có link

[Triển khai lên Render](https://render.com/deploy?repo=https://github.com/viet25102006-blip/chuyen-giong-noi-thanh-van-ban/tree/claude/compassionate-hypatia-uy1gkl): đăng nhập, điền `APP_PASSWORD` (mật khẩu vào web, bắt buộc) và `ANTHROPIC_API_KEY`, rồi bấm Apply. Cấu hình nằm trong `render.yaml`.

## Chạy trên máy tính

Cần [Node.js](https://nodejs.org) 22 trở lên.

```bash
npm install
```

Chép `.env.example` thành `.env` rồi điền:

- `ANTHROPIC_API_KEY`: khóa Claude API, lấy tại <https://platform.claude.com>. Thiếu khóa thì phần đọc vẫn chạy, phần AI tắt. AI tính phí theo lượng chữ gửi và nhận.
- `APP_PASSWORD`: mật khẩu vào web. Không đặt thì chỉ mở được trên chính máy đó.

```bash
npm start
```

Mở <http://localhost:3000>.

## Dùng trên điện thoại

- **Cùng Wi-Fi:** đặt `APP_PASSWORD`, chạy lại, rồi mở `http://<địa chỉ IP của máy tính>:3000`. Khi trình duyệt hỏi, tên người dùng gõ gì cũng được, trừ khi bạn đặt `APP_USER`. Kiểu này không dùng được “Nói để gõ”, vì trình duyệt chỉ cho dùng micro qua https.
- **Mọi nơi:** đưa lên một dịch vụ chạy Node.js có https (Render, Railway…). Lệnh cài `npm install`, lệnh chạy `npm start`, khai báo hai biến ở trên. Luôn đặt mật khẩu để người lạ không tiêu tiền API của bạn.

## Cần biết

- Tài liệu, kỹ năng, đề thi và trò chuyện nằm trong trình duyệt của từng thiết bị, không tự đồng bộ. Máy chủ không lưu gì.
- Khi dùng AI, nội dung liên quan được gửi tới Claude API (Anthropic). Khi nghe giọng tự nhiên, văn bản được gửi tới dịch vụ giọng đọc của Microsoft Edge.
- Giọng tự nhiên dùng dịch vụ của trình duyệt Edge qua thư viện không chính thức `msedge-tts`: miễn phí nhưng Microsoft có thể thay đổi hoặc chặn. Khi hỏng, web chuyển sang giọng có sẵn trên thiết bị.
- YouTube hay chặn máy chủ đặt trên đám mây. Khi đó hãy chép bản lời thoại của video và dán vào mục “Dán văn bản”.
- AI có thể sai. Đáp án do AI tự giải được đánh dấu trong phần kết quả thi.

## Kiểm thử

```bash
npm test
```
