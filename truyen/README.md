# Thiên Tông Truyện — website đọc & đăng truyện tranh

Website đọc **manga / manhua / manhwa**: ai cũng có thể đăng ký, đăng truyện và đăng chương. Có bán chương bằng xu, và trang quản trị đầy đủ cho admin.

Công nghệ: Node.js (>= 22.13) + Express + SQLite có sẵn trong Node (`node:sqlite`) + sharp (xử lý ảnh). Không cần cài database riêng.

## Tính năng

**Người đọc**
- Trang chủ: xem nhiều, mới cập nhật, truyện mới. Có trang duyệt truyện lọc theo loại, thể loại, tình trạng và sắp xếp.
- Tìm kiếm không cần gõ dấu ("thien tong" vẫn ra "Thiên Tông Ký").
- Trình đọc cuộn dọc, ảnh lazy-load. Chuyển chương bằng phím ← → hoặc ô chọn chương. Thanh điều hướng tự ẩn khi cuộn.
- Theo dõi truyện (tủ truyện), lịch sử đọc với nút "Đọc tiếp", bình luận theo truyện và theo chương.
- Báo cáo vi phạm cho truyện, chương và bình luận.
- Đăng ký, đăng nhập, đổi mật khẩu.

**Người đăng truyện**
- Tạo truyện với ảnh bìa, thể loại, giới thiệu. Sửa và xoá được.
- Đăng chương bằng cách kéo thả nhiều ảnh. Ảnh tự sắp theo tên file (1, 2, … 10) và có thanh tiến trình khi tải lên.
- Đặt giá chương bằng xu (0 = miễn phí). Mỗi lần có người mua, người đăng nhận một phần xu (mặc định 70%).
- Sửa, ẩn hoặc xoá chương. Chương đã có người mua thì người đăng chỉ ẩn được, không xoá được.

**Mua chương / xu**
- Người đọc tạo yêu cầu nạp xu và nhận mã chuyển khoản, ví dụ `TT12ABCD`.
- Admin đối chiếu sao kê ngân hàng rồi bấm **Duyệt** để cộng xu.
- Mua chương là giao dịch trọn vẹn: không thể trừ xu hai lần hay cộng trùng.
- Ảnh của chương trả phí được kiểm tra quyền trước khi gửi, nên có lộ link ảnh thì người chưa mua vẫn không xem được.

**Admin** (`/admin`)
- **Bảo trì**: bật/tắt bằng một nút và sửa được dòng thông báo. Khi bật, chỉ admin dùng được website.
- **Thành viên**: khoá tài khoản (1/3/7/30 ngày hoặc vĩnh viễn, kèm lý do), mở khoá, cộng/trừ xu, cấp/bỏ quyền admin, đăng xuất khỏi mọi thiết bị, đặt lại mật khẩu.
- **Truyện**: duyệt truyện mới (nếu bật chế độ duyệt), ẩn/hiện, sửa, xoá.
- **Nạp xu**: duyệt hoặc từ chối yêu cầu nạp.
- **Báo cáo** và **Bình luận**: xử lý báo cáo vi phạm, xoá bình luận.
- **Cài đặt**: tên website, thông báo đầu trang, mở/đóng đăng ký, mở/đóng đăng truyện, tỉ giá xu, % chia cho người đăng, giá chương tối đa, thông tin ngân hàng.
- **Hiệu năng / chống lag**:
  - Theo dõi độ trễ xử lý, RAM, thời gian phản hồi, lượt truy cập theo phút, các request chậm nhất, dung lượng ảnh, database và ổ đĩa.
  - Nút sửa lag: xoá cache, tối ưu database, dọn phiên hết hạn, dọn file rác.
- **Nhật ký**: ghi lại mọi thao tác của admin.

**Chống lag có sẵn**
- Ảnh tải lên được tự nén sang WebP và thu nhỏ về chiều ngang 1000px.
- Dải manhwa dài được tự cắt thành nhiều đoạn, giúp trang mở nhanh hơn nhiều.
- Trang chủ và danh sách được cache trong RAM, ảnh được cache trên trình duyệt (bìa 30 ngày).
- Bật nén gzip, SQLite chạy chế độ WAL kèm index.
- Giới hạn tần suất request theo IP và theo tài khoản để chống spam và flood.

**Bảo mật**
- Mật khẩu băm bằng scrypt. Cookie phiên đăng nhập là HttpOnly và SameSite.
- Chống CSRF, có header CSP và nosniff.
- Đăng nhập sai 5 lần thì tài khoản bị khoá 5 phút.

## Chạy thử trên máy

```bash
cd truyen
npm install
npm start          # mở http://localhost:3000
npm test           # kiểm thử toàn bộ luồng (tự tạo dữ liệu tạm)
```

**Tài khoản đăng ký đầu tiên sẽ tự thành admin.** Hãy đăng ký tài khoản của bạn ngay sau khi deploy.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 3000 | Cổng chạy (Render tự đặt) |
| `DATA_DIR` | `./data` | Thư mục chứa database + ảnh. **Phải là ổ đĩa lưu lâu dài** |
| `ADMIN_USERS` | (trống) | Danh sách tên được ép làm admin khi khởi động, ví dụ `sown,abc` |
| `RATE_PER_MIN` | 600 | Số request tối đa mỗi IP mỗi phút |

## Deploy lên Render

1. Tạo **New + → Web Service** và chọn repo `ThanBiGioi`.
2. Điền các mục sau:
   - **Root Directory**: `truyen` (quan trọng, vì web này nằm trong thư mục `truyen/`)
   - **Runtime**: Node, **Region**: Singapore
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/healthz`
3. Chọn gói **Starter** và gắn thêm ổ đĩa:
   - **Disks → Add Disk**, Mount Path `/var/data`, dung lượng tuỳ số ảnh (ảnh đã nén WebP, 10 GB đủ cho rất nhiều chương).
   - Thêm biến môi trường `DATA_DIR=/var/data`.
   - Gói Free không có ổ đĩa lâu dài: mỗi lần khởi động lại sẽ **mất hết truyện và tài khoản**.
4. Deploy xong, mở trang web và **đăng ký ngay để thành admin**.
5. Vào **Admin → Cài đặt** để điền thông tin ngân hàng cho trang nạp xu.

### Trỏ tên miền

Vào Render, mở **Settings → Custom Domains** và thêm tên miền. Sau đó tạo bản ghi DNS bên Yunamo theo đúng giá trị Render hiển thị (CNAME về `xxx.onrender.com`, hoặc bản ghi A). Render tự cấp HTTPS miễn phí.

## Lưu ý

- Nạp xu đang dùng cách **chuyển khoản rồi admin duyệt tay**. Muốn tự động cộng xu (VNPay, MoMo, PayOS…) thì cần đăng ký tài khoản merchant với cổng thanh toán rồi tích hợp thêm.
- Nhớ sao lưu thư mục `DATA_DIR` định kỳ (database `app.db` + ảnh).
- Nội dung do thành viên đăng. Admin nên bật chế độ duyệt truyện và xử lý báo cáo vi phạm bản quyền thường xuyên.
