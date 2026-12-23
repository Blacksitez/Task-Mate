# Task-Mate

เช็กลิสต์งานส่วนตัวและงานกลุ่ม ทำด้วย React + Vite พร้อมเตรียม Supabase client ไว้เชื่อม Auth, Database และ Realtime

## เริ่มใช้งาน

1. ติดตั้ง Node.js รุ่นปัจจุบัน
2. รัน `npm install`
3. รัน `npm run dev` แล้วเปิด URL ที่ Vite แสดงใน terminal

ข้อมูลส่วนตัวในหน้าเว็บเก็บไว้ในเบราว์เซอร์ของอุปกรณ์นั้น ส่วนการซิงก์งานกลุ่มจะเปิดหลังตั้งค่าตารางและสิทธิ์ใน Supabase

## Supabase

- ค่าฝั่งแอปอยู่ใน `.env.local` และไฟล์นี้ถูก Git ignore
- ใช้ `VITE_SUPABASE_URL` และ `VITE_SUPABASE_PUBLISHABLE_KEY`
- ห้ามใส่ secret key หรือ service-role key ใน frontend
- CLI ใช้ผ่าน `npx supabase`; โปรเจกต์นี้มีโฟลเดอร์ `supabase/` สำหรับ config และ migrations

## นำขึ้นโฮสต์ฟรีด้วย GitHub Pages

รีโปต้องเป็น Public เพื่อใช้ GitHub Pages บนแพ็กเกจฟรี การ deploy ใช้ GitHub Actions ที่เตรียมไว้ใน `.github/workflows/deploy-pages.yml`

1. ใน GitHub เปิด Settings > Secrets and variables > Actions > Variables แล้วเพิ่ม `VITE_SUPABASE_URL` และ `VITE_SUPABASE_PUBLISHABLE_KEY` จาก Supabase project
2. เปิด Settings > Pages แล้วตั้ง Source เป็น GitHub Actions
3. Push โค้ดไป branch `main` หรือสั่ง workflow `Deploy Task-Mate to GitHub Pages` ที่แท็บ Actions
4. เว็บจะอยู่ที่ `https://blacksitez.github.io/Task-Mate/`
5. ใน Supabase Dashboard เปิด Authentication > URL Configuration แล้วเพิ่ม `https://blacksitez.github.io/Task-Mate/` ใน Redirect URLs

ค่าที่ขึ้นต้นด้วย `VITE_` จะถูกใส่ลงในไฟล์หน้าเว็บที่ทุกคนดาวน์โหลดได้ ให้ใส่เฉพาะ Supabase URL และ publishable key ห้ามใช้ secret key หรือ service-role key
