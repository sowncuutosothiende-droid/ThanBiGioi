# THIÊN TÔNG HORROR v12 (co-op kinh dị — tài khoản + Server 1 / Server 2)

## v12 — đăng ký / đăng nhập, Server 1 / Server 2, bỏ tạo phòng
- **Tài khoản**: đăng ký (tên 3–14 ký tự chữ/số/_/-, mật khẩu 6–64) và đăng nhập ngay trong màn hình BẮT ĐẦU. Mật khẩu băm **scrypt** có muối riêng; phiên đăng nhập là mã ngẫu nhiên 256-bit (server chỉ lưu SHA-256 của mã, hạn 30 ngày, tối đa 5 thiết bị); sai mật khẩu 5 lần thì khoá tài khoản 60 giây; giới hạn số lần đăng ký/đăng nhập theo IP. Một tài khoản chỉ vào được 1 chỗ cùng lúc (vào nơi khác thì phiên cũ bị đá).
- Level, chỉ số, kho đồ **và skin độc quyền đã mở** lưu theo tài khoản → đăng nhập máy nào cũng có. Máy đã từng chơi bản v11 thì lúc đăng ký sẽ **nhận lại nhân vật cũ** (theo `he_pid`).
- **Hai server**: Server 1 và Server 2, mỗi cái là một thế giới chung riêng, không giới hạn người. Chọn server sau khi đăng nhập (có số người đang chơi). **Đã bỏ hẳn việc tạo phòng / mã phòng.** Đổi server: Esc → CÀI ĐẶT → ĐỔI SERVER.
- TIẾP TỤC: vào lại đúng server + nhân vật gần nhất; hết phiên thì tự hiện form đăng nhập.
- Dữ liệu: `data/accounts.json` (tài khoản + phiên) và `data/profiles.json` (nhân vật); đổi thư mục bằng `DATA_DIR`. **Phải giữ thư mục này khi deploy.** Nên chạy sau HTTPS (wss) để mật khẩu không đi trên đường truyền trần.
- Kiểm thử: `node tools/acctest.js` (tài khoản/2 server), `worldtest.js [số bot]`; `smoketest.js`/`looptest.js` dùng `TEST_ROOMS=1` (phòng riêng chỉ để test tự động, không có trong giao diện).

## v11 — thế giới chung + phòng thường, chọn nhân vật trong game, kho đồ / level / chỉ số
- (v11, nay thay bằng Server 1/2 ở v12) Hai chế độ:
  - 🌐 **Thế giới chung** (`#WORLD`): một map duy nhất, **không giới hạn người**, ai vào cũng gặp nhau. Server chỉ gửi cho mỗi người những gì ở gần họ. Chết sẽ tự hồi sinh ở khu an toàn; cổng thoát mở theo chu kỳ.
  - 🔒 **Phòng thường** (mã phòng, tối đa 8 người): chơi riêng với bạn bè như trước.
- **Bỏ bảng chọn 3 nhân vật ở form đầu.** Vào thẳng game, **bảng chọn nhân vật hiện ngay trong game** (3 nhân vật + skin độc quyền). Nút **TIẾP TỤC** bỏ qua bảng chọn; đổi nhân vật bất cứ lúc nào bằng nút 👤 hoặc phím **P**.
- **Skin độc quyền** nhập mã để mở (lưu trên máy, mở một lần dùng mãi):
  - Kim Tiền: `KIMTIEN11` (đổi bằng biến môi trường `SKIN_CODE_KIMTIEN`)
  - **Trừ Tà Sư** (mới, độc quyền): `TRUTA88` (đổi bằng `SKIN_CODE_TRUTA`) — sprite, đòn đánh, VFX riêng; dùng chung âm thanh với skin gốc.
- **Hệ thống level / máu / chỉ số** (lưu trên server theo `he_pid` của trình duyệt, dùng chung cho cả 2 chế độ):
  - Level tối đa 50, mỗi level +3 điểm chỉ số: **Thể lực (máu), Sức mạnh (sát thương), Nhanh nhẹn (tốc độ + chí mạng), Phòng thủ (giảm sát thương)**.
  - Quái cho kinh nghiệm; đồng đội gần đó chia 50%. Boss cho nhiều hơn. Quái mạnh dần theo level trung bình của người chơi.
  - **Kho đồ 20 ô**, 3 ô trang bị (Vũ khí / Giáp / Bùa), độ hiếm Thường → Hiếm → Sử Thi → Huyền Thoại; quái rơi đồ, boss luôn rơi. Bình máu hồi 25% / 50% (hồi chiêu 3 giây).
  - Phím: **I** kho đồ · **C** chỉ số · **H** uống bình nhanh · **P** chọn nhân vật · **Esc** cài đặt. Điện thoại: nút 🎒 🧪 👤 và nút bình trên màn hình.
- Lưu dữ liệu: `data/profiles.json` (đổi thư mục bằng `DATA_DIR`). Nhớ giữ thư mục này khi deploy, nếu không mất level.
- Kiểm thử: `node tools/smoketest.js`, `looptest.js`, `progtest.js`, `worldtest.js [số bot]`.
- Giới hạn thật: server là 1 tiến trình Node; thử với 120 bot giả lập trong 1 máy thì mỗi tick ~11 ms (ngân sách 33 ms), nên khoảng vài trăm người cùng lúc là hợp lý cho 1 máy. Muốn hơn nữa cần tách nhiều shard.

## v10.6 — mp3 hiệu ứng riêng cho nhân vật, quái và nhạc boss
Rà lại game thì thiếu: 3 nhân vật (Bóng Đêm / Huyết Hoa / Kim Tiền) cùng dùng **chung một tiếng synth** cho 5 skill, 4 loại quái chết cùng **một tiếng**, và Tiêu Dao Tử chưa có nhạc riêng. Đã thêm:
- `public/assets/sfx/{bolt,slash,burst,quake,dash}_{0,1,2}.mp3` — 15 tiếng skill, mỗi nhân vật một chất riêng:
  Bóng Đêm (0) tối, sub nặng, hụt hơi · Huyết Hoa (1) sắc, ướt, chói (tia, tiếng chém kim loại, hoa nở máu) · Kim Tiền (2) tiếng đồng/chiêng, xu leng keng, lửa.
- `public/assets/sfx/die_{g,s,b,t}.mp3` — tiếng chết của ghoul (rên ọc ạch), stalker (rít), Vua Hồn Ma (gào dài rồi vỡ vụn), Tiêu Dao Tử (gầm sụp xuống).
- `public/assets/music_tdt.mp3` — nhạc săn mồi 60s lặp liền mạch (nhịp tim, dây rít nghịch âm, tiếng khịt đánh hơi, riser vào điểm nối). Tự phát khi Tiêu Dao Tử còn sống trên bản đồ (kể cả vào phòng giữa chừng), fade-in 2s, nhạc nền thường tự nhỏ xuống 30%; boss chết / hết ván thì fade-out. Tắt bằng phím **M** / nút 🔊 như mọi âm thanh khác.
- Client tải các mp3 1 lần rồi phát qua WebAudio (tiếng skill/quái đi theo thanh **HIỆU ỨNG**, nhạc boss đi theo thanh **NHẠC NỀN** ở màn hình ÂM THANH; nút nghe thử phát đúng tiếng nhân vật đang chọn) (có biến thiên tốc độ ±4% cho tiếng skill để đỡ lặp). **Thiếu file hoặc chưa tải xong thì tự dùng tiếng synth cũ**, nên không bao giờ mất tiếng. Chỉnh âm lượng từng loại: `SFXG` ở đầu khối audio trong `client.js`; âm lượng nhạc boss: số `0.6` trong `themeSync()` và `applyVol()`.
- Tạo lại / chỉnh âm thanh: `python3 tools/make_sfx.py` (cần numpy, scipy, ffmpeg), hoặc `python3 tools/make_sfx.py bolt_1 die_t theme` để làm riêng vài file.

## v10.5 — màn hình tiêu đề + cài đặt + âm thanh + save
- Mở game là **màn hình tiêu đề ngang**: ảnh nền `assets/title_bg.jpg` (dựng 1920x1080 từ ảnh dọc), 4 nút khung gai `ui_btn1..4.png`: **BẮT ĐẦU** (mở form tên/phòng/nhân vật, có nút ‹ QUAY LẠI) · **TIẾP TỤC** (vào lại thẳng phòng + tên + nhân vật của lần chơi trước; xám nếu chưa có save) · **CÀI ĐẶT** · **ÂM THANH**.
- **Save** (`localStorage he_save`): tên, mã phòng, nhân vật, giờ vào gần nhất, ghi mỗi lần vào ván thành công. Người chơi cũ (đã có `he_name`/`he_room`) tự có save. CÀI ĐẶT → XOÁ SAVE (chạm 2 lần).
- **Cài đặt** (lưu `he_perf`, `he_opts`): đồ hoạ CAO/VỪA/THẤP, rung màn hình, toàn màn hình + khoá ngang (điện thoại).
- **Âm thanh** (lưu `he_audio`): thanh trượt Tổng / Nhạc nền / Hiệu ứng + bật/tắt tiếng + nút nghe thử. Nhạc nền phát ngay từ màn hình tiêu đề sau lần chạm đầu.
- **Mặc định ngang**: `manifest.webmanifest` (`orientation: landscape`, cài ra màn hình chính sẽ luôn ngang) + lần chạm đầu trên điện thoại tự vào toàn màn hình và khoá ngang (Chrome/Android). Đang dọc thì hiện lớp "XOAY NGANG" cả ở màn hình tiêu đề (iOS không khoá được hướng nên chỉ nhắc xoay).
- Đổi ảnh nền: thay `assets/title_bg.jpg` (nên 16:9, nhân vật ở giữa vì cột nút nằm bên trái).

## v10.4 — nhạc nền
- Thêm nhạc nền kinh dị lặp vô hạn `public/assets/music_ambient.mp3` (Dark Horror Ambient, 3 phút), tự phát khi bấm VÀO GAME, fade-in 2.5s, mix chung với tiếng synth sẵn có.
- Phím **M** hoặc nút 🔊 cạnh FIX LAG: tắt/bật cả nhạc lẫn hiệu ứng (điện thoại không có phím M nên dùng nút). Chuyển tab thì nhạc tự dừng, quay lại tự phát tiếp.
- Server phục vụ mp3 có hỗ trợ `Range` (Safari/iOS cần) + cache 1 ngày. Chỉnh âm lượng nhạc: `bgmVol` trong object `AU` (`client.js`, mặc định 0.42).

## v10.3 — boss Tiêu Dao Tử + gộp bản cốt truyện & joystick
- Gộp `v10_cotruyen` + `v10_joystick`: giữ joystick nổi / FIX LAG / chống kẹt cảm ứng của bản joystick, thêm lại **màn cốt truyện mở đầu** + nút "ĐỌC CỐT TRUYỆN" + khung hướng dẫn phím ở menu (bản joystick bị mất).
- **Tiêu Dao Tử** (`type 't'`): boss săn mồi lang thang, xuất hiện 1 lần/ván khi nhặt chìa khoá đầu tiên hoặc sau 120s. Sprite 4 hướng (đi + đứng/ra đòn) `mon_t.png`, hiệu ứng `vfx_t.png`, dựng bằng `tools/build_tdt.py` từ `tools/src/tdt_*.png`.
  - **Tiếng Gầm**: gồng 0.65s rồi gầm bán kính 300, người chơi trúng bị **giảm 50% tốc độ 3.5s** (+8 dmg).
  - **Vồ Mồi**: khoá người chơi gần nhất (150–560px, nhìn thấy), báo trước bằng vệt cam rồi lao tới, đáp đất gây 30 dmg + hất văng.
  - **Đánh Hơi**: dò người chơi trong 1500px (xuyên tường), đánh dấu tâm ngắm trên đầu mục tiêu và truy đuổi 8s; bị đánh hơi thì boss hiện trên minimap.
  - **Cuồng Sát**: khi máu < 65%: 8s tăng 60% tốc độ, x1.5 sát thương, đánh nhanh hơn, vồ mồi hồi nhanh (hồi chiêu 24s).
  - Thanh máu riêng "TIÊU DAO TỬ" (đổi màu khi cuồng sát), chết rơi 4 bình máu. Chỉnh thông số ở `ETYPE.t` và `TDT` trong `server/game.js`.

## v10.2 — joystick mới
- Joystick cảm ứng dùng ảnh vòng gai + núm hồng ngọc (`ui_joy_ring.png`, `ui_joy_knob.png`), đã xoá logo Gemini (`tools/build_joystick.py`). Chạy nhanh: núm phát sáng vàng.

## v10.1 — sửa di chuyển + FIX LAG
- Joystick cảm ứng nổi: chạm bất kỳ đâu nửa trái màn hình, vùng chết rộng hơn, chạy nhanh chỉ khi kéo vượt vòng (knob vàng).
- Hết tự chạy/tự bắn: nhả hết input khi mất ngón tay, mất focus, xoay màn, vào/ra toàn màn hình, đổi tab.
- Nút ⚡ FIX LAG (phím L): đồng bộ lại + dọn hiệu ứng + giảm đồ hoạ theo vòng; nhớ mức đã chọn.

## v10 — thay đổi
- HUD mới: khung gai + avatar nhân vật, thanh máu (có số, vệt mất máu), thanh sức bền, tên người chơi.
- Sửa cứu đồng đội: tầm cứu 84px, người đi cứu thấy thanh tiến độ, gợi ý "Giữ F / Chạm CỨU".
- Mobile: nút CỨU chạm 1 lần là tự cứu tới xong (chạm lại để huỷ); cần di chuyển nâng cao hơn.
- Kim Tiền thành skin độc quyền: nhập mã ở menu để mở (mã kiểm tra ở server, đổi bằng biến môi trường `SKIN_CODE_KIMTIEN`).

Game top-down pixel-art, chơi trên trình duyệt, multiplayer realtime qua WebSocket.
**Không cần cài thư viện nào** – chỉ cần Node.js ≥ 18.

## Chạy

```bash
cd horror-game
npm start            # hoặc: node server/index.js
# mở http://localhost:3000
```

* Cùng **mã phòng** = cùng một ván. Link dạng `http://host:3000/#PHONG1` sẽ tự điền mã phòng – gửi cho bạn bè.
* Chơi qua mạng LAN: bạn bè mở `http://<IP máy bạn>:3000`.
* Chơi qua Internet: chạy trên VPS / Render / Fly.io / Railway (đặt biến `PORT`), hoặc dùng `ngrok http 3000`.
  Client tự dùng `wss://` khi trang chạy bằng HTTPS.
* Kiểm tra server: `npm test` (bot 2 người chơi: join, di chuyển, 5 kỹ năng, đồng bộ skin).

## Cách chơi

Tìm **3 chìa khoá** (nhà mộ ở nghĩa địa → thư viện dinh thự → bàn thờ hầm tế lễ). Khi đủ 3 chìa, cổng hầm mộ ở
đầm lầy đông bắc mở ra và **Vua Hồn Ma** thức dậy. Cả đội thoát (hoặc hạ boss) là thắng; chết hết là thua, ván mới tự bắt đầu.

| Phím | Hành động |
|---|---|
| WASD / Shift | Di chuyển / chạy (tốn sức bền, quái nghe thấy xa hơn) |
| Chuột trái | Cầu bóng tối (bắn xa) |
| Chuột phải | Chém cung |
| Q | Nổ năng lượng quanh người |
| E | Đập đất tại con trỏ (có báo trước 0.6s) |
| Space | Lướt, bất tử ngắn, gây sát thương khi xuyên quái |
| F (giữ cạnh đồng đội) | Cứu người đang gục (3s, họ chỉ gục được 35s) |
| Enter / Tab / M | Chat / xem đồng đội khi đã chết / tắt âm |
| L (hoặc nút ⚡ FIX LAG) | Sửa lag: đồng bộ lại mạng, dọn hiệu ứng, hạ đồ hoạ 1 bậc (CAO → VỪA → THẤP → CAO) |

Ba nhân vật (chọn ở menu, chỉ khác hình ảnh/hiệu ứng, cùng chỉ số):
**Bóng Đêm** (áo choàng tím), **Huyết Hoa** (giáo đỏ, VFX riêng: chùm tia, trăng khuyết, hoa bỉ ngạn, cột máu, ảnh dịch chuyển) và
**Kim Tiền** (mặt nạ tiền vàng, kiếm đồng, VFX riêng: cá chép lửa = cầu bắn, trăng khuyết xích tiền = chém, lốc xoáy tiền = nổ Q, trận đồ tiền + cột lửa = đập đất E, mũi tên tiền = lướt).
Nhân vật quay theo hướng chuột (nhìn trước/sau/ngang).

## Kiến trúc

```
server/index.js   HTTP tĩnh + WebSocket (tự cài RFC6455 trong ws.js), vòng lặp 30 Hz, snapshot 15 Hz
server/game.js    Room: người chơi, quái (ghoul / stalker / boss), đạn, kỹ năng, hồi sinh, thắng-thua
server/mapgen.js  Dựng map 64x48 ô từ tile + prop (nghĩa địa, dinh thự, đầm lầy, hầm mộ, phòng tế lễ)
public/shared.js  Va chạm + di chuyển dùng chung server/client (client dự đoán, server quyết định)
public/client.js  Render canvas, animation, ánh sáng/bóng tối, VFX, HUD, âm thanh tổng hợp (WebAudio)
public/assets/    Atlas đã cắt từ sheet gốc (+ *.json mô tả frame)
tools/            Script Python (PIL/numpy/scipy) cắt sheet gốc -> atlas; sheet gốc bỏ vào tools/src (bản zip này không kèm để nhẹ)
```

Mạng: client gửi đúng 1 input/tick (30 Hz) có số thứ tự; server trả `ack`. Client dự đoán và replay các input chưa ack
(không giật), người chơi khác/quái được nội suy ~100 ms.

## Thêm / đổi asset

1. Thả sheet mới vào `tools/src/` (tạo thư mục nếu chưa có), chỉnh `tools/build_new_assets.py` (hàng, số frame, tâm), chạy `python3 tools/build_new_assets.py`.
2. Khai báo tên anim trong `public/assets/skins2.json` (script tự sinh) và dùng ở `playerSprite()` / `drawEnemy()` trong `client.js`.
3. `slice_chars.py`, `slice_tiles.py`, `export_*.py` là script cắt 3 sheet đầu (nhân vật tím, tileset); đường dẫn trỏ tới file gốc đã upload nên chỉ để tham khảo.

Chế độ dev: `HE_DEBUG=1 node server/index.js` đặt sẵn 1 ghoul, 1 stalker, 1 boss cạnh điểm xuất hiện để xem sprite quái.

## Ghi chú

* **Điện thoại:** tự bật giao diện cảm ứng (cần analog trái, nút bắn lớn tự nhắm quái gần nhất – kéo ngón tay trên nút để nhắm tay, 4 nút kỹ năng, nút CỨU). Nên xoay ngang; game tự xin toàn màn hình.
* Khung UI (banner tiêu đề, nameplate) lấy từ ảnh bạn gửi: `public/assets/ui_title.png`, `ui_plate.png`.
* Skin Kim Tiền: `tools/clean_watermark.py` xoá logo Gemini khỏi 2 sheet gốc (`tools/src/skin4_*_raw.png`), `tools/build_skin4.py` cắt ra `char_c.png` + `vfx_c.png` và ghi thêm `c` / `vfxc` vào `skins2.json`. `skin4_run.png` thêm 4 hướng chạy (xuống/lên/trái/phải) dùng khi giữ Shift và khi lướt, kèm bụi vàng + vòng sóng dưới chân. Sheet nhân vật chỉ có idle trước/sau + 2 hàng đi ngang (trái/phải), không có frame đánh riêng nên khi dùng skill nhân vật chỉ nhún nhẹ, phần đánh do VFX đảm nhiệm.
* Skin tím có thêm 12 frame đi ngang (hàng 3–4 của sheet skin 2) nhưng chưa dùng vì đã có walk/run 8 frame từ sheet đầu.
