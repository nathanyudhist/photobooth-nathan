require('dotenv').config();
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = 3000;

// Inisialisasi Supabase dengan Secret Key (akses penuh / bypass RLS)
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY
);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve file statis dari folder public
app.use(express.static('public'));

// Endpoint untuk menyajikan gambar - redirect ke URL publik Supabase Storage
app.get('/uploads/:filename', async (req, res) => {
  try {
    const safeFilename = path.basename(req.params.filename);

    // Ambil URL publik file dari Supabase Storage
    const { data } = supabase.storage
      .from('photos')
      .getPublicUrl(safeFilename);

    if (data && data.publicUrl) {
      // Redirect langsung ke URL publik Supabase (lebih cepat & efisien)
      res.redirect(data.publicUrl);
    } else {
      res.status(404).send('Foto tidak ditemukan.');
    }
  } catch (error) {
    console.error('Error saat menyajikan foto:', error);
    res.status(500).send('Gagal memuat foto.');
  }
});

// Endpoint untuk mendownload gambar - memaksa browser melakukan download attachment
app.get('/download/:filename', async (req, res) => {
  try {
    const safeFilename = path.basename(req.params.filename);

    // Download file langsung dari Supabase Storage
    const { data, error } = await supabase.storage
      .from('photos')
      .download(safeFilename);

    if (error || !data) {
      throw error || new Error('Berkas tidak ditemukan di cloud storage');
    }

    // Konversi Blob dari Supabase ke Node Buffer
    const arrayBuffer = await data.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Kirim attachment untuk memicu dialog unduhan di browser
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Type', 'image/png');
    res.send(buffer);
  } catch (error) {
    console.error('Error saat mengunduh foto:', error);
    res.status(500).send('Gagal mengunduh foto.');
  }
});

// Endpoint upload foto ke Supabase Storage + simpan metadata ke database
// Menggunakan express.raw() bawaan Express - tanpa Multer
app.post('/upload', express.raw({ type: 'image/png', limit: '10mb' }), async (req, res) => {
  if (!req.body || req.body.length === 0) {
    return res.status(400).json({ success: false, error: 'Tidak ada file yang diunggah' });
  }

  const timestamp = Date.now();
  const filename = 'photo_' + timestamp + '.png';

  try {
    // 1. Unggah buffer biner langsung ke Supabase Storage (bucket: photos)
    const { error: uploadError } = await supabase.storage
      .from('photos')
      .upload(filename, req.body, {
        contentType: 'image/png',
        upsert: false
      });

    if (uploadError) throw uploadError;

    // 2. Ambil URL publik file yang baru diunggah
    const { data: urlData } = supabase.storage
      .from('photos')
      .getPublicUrl(filename);

    const publicUrl = urlData.publicUrl;

    // 3. Simpan metadata ke tabel photos di Supabase Database
    const { error: dbError } = await supabase
      .from('photos')
      .insert([{ filename, url: publicUrl, created_at: new Date(timestamp).toISOString() }]);

    if (dbError) throw dbError;

    res.json({
      success: true,
      filename: filename,
      url: '/uploads/' + filename
    });
  } catch (error) {
    console.error('Gagal mengunggah foto ke Supabase:', error);
    res.status(500).json({ success: false, error: 'Gagal menyimpan foto ke cloud' });
  }
});

// Endpoint halaman galeri
app.get('/gallery', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'gallery.html'));
});

// Endpoint API galeri - ambil daftar foto dari Supabase Database
app.get('/api/photos', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('photos')
      .select('filename, url')
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Kembalikan list dengan URL lokal agar frontend tidak perlu diubah
    const photos = data.map(row => ({
      filename: row.filename,
      url: '/uploads/' + row.filename
    }));

    res.json(photos);
  } catch (error) {
    console.error('Gagal mengambil daftar foto:', error);
    res.status(500).json({ error: 'Gagal membaca daftar foto dari cloud' });
  }
});

// Endpoint hapus foto dari Supabase Storage + Database
app.post('/delete', async (req, res) => {
  const { filename } = req.body;
  if (!filename) {
    return res.status(400).json({ success: false, error: 'Nama file tidak boleh kosong' });
  }

  const safeFilename = path.basename(filename);

  try {
    // 1. Hapus file dari Supabase Storage
    const { error: storageError } = await supabase.storage
      .from('photos')
      .remove([safeFilename]);

    if (storageError) throw storageError;

    // 2. Hapus record dari tabel photos di database
    const { error: dbError } = await supabase
      .from('photos')
      .delete()
      .eq('filename', safeFilename);

    if (dbError) throw dbError;

    res.json({ success: true, message: `Foto ${safeFilename} berhasil dihapus dari cloud` });
  } catch (error) {
    console.error('Gagal menghapus foto:', error);
    res.status(500).json({ success: false, error: 'Gagal menghapus foto dari cloud' });
  }
});

// Jalankan server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Terhubung ke Supabase: ${process.env.SUPABASE_URL}`);
});