# THIÊN TÔNG HONOR v10 (co-op kinh dị 1–8 người)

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
