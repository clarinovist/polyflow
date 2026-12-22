/**
 * Konstanta bersama (klien + server) untuk saran nama lewat wajah di kiosk.
 *
 * Model: OpenCV Zoo (https://github.com/opencv/opencv_zoo)
 *  - YuNet  face_detection_yunet_2023mar.onnx  (MIT)
 *  - SFace  face_recognition_sface_2021dec.onnx (Apache-2.0, fp32)
 * Wajah hanya MENYARANKAN nama; PIN tetap satu-satunya otorisasi absen.
 */

/** Versi model yang menghasilkan embedding; embedding beda versi tidak boleh dibandingkan. */
export const FACE_MODEL_VERSION = 'sface-2021dec-fp32';

/** Panjang vektor keluaran SFace (output "fc1" = [1,128]). */
export const FACE_EMBEDDING_DIM = 128;

/**
 * Selisih norma L2 yang masih dianggap "sudah dinormalisasi". Klien mengirim
 * vektor float32 yang dinormalisasi lalu diserialisasi lewat JSON.
 */
export const EMBEDDING_NORM_TOLERANCE = 0.02;

/**
 * Ambang cosine "orang yang sama" SFace. Sumber: opencv_zoo
 * models/face_recognition_sface/sface.py (_threshold_cosine = 0.363) dan
 * opencv samples/dnn/face_detect.cpp (cosine_similar_thresh = 0.363).
 */
export const FACE_MATCH_THRESHOLD = 0.363;

/**
 * Kiosk: wajah terbesar dianggap orang di depan kamera bila wajah terbesar
 * kedua luasnya paling banyak sekian kali wajah terbesar. Orang yang antre di
 * belakang tampak jauh lebih kecil, sedangkan dua orang yang sama-sama dekat
 * kamera (rasio di atas ambang) tetap ditolak.
 */
export const FACE_DOMINANT_MAX_SECOND_AREA_RATIO = 0.25;

/** Hasil pengambilan wajah di kiosk saat Masuk (telemetri, tanpa data pribadi). */
export const FACE_CAPTURE_OUTCOMES = [
    'captured',
    'engine_not_ready',
    'no_video',
    'no_face',
    'multiple_faces',
    'timeout',
    'error',
    'not_requested',
] as const;

/** Durasi capture -> hasil yang masih masuk akal untuk dicatat server. */
export const FACE_DIAGNOSTIC_MAX_DURATION_MS = 120_000;

/** Jumlah kandidat nama maksimum yang ditampilkan di kiosk. */
export const FACE_MAX_SUGGESTIONS = 3;

/** Embedding terbaru yang disimpan per karyawan per versi model. */
export const FACE_MAX_EMBEDDINGS_PER_EMPLOYEE = 10;

/** Foto wajah unggahan HRD per karyawan (tidak ikut dipangkas). */
export const FACE_MAX_HRD_PHOTOS_PER_EMPLOYEE = 3;
/** Ukuran maksimum satu foto unggahan HRD (sesudah dikompres di browser). */
export const FACE_HRD_PHOTO_MAX_BYTES = 4 * 1024 * 1024;

/**
 * Bangun referensi dari selfie lama (HRD). Selfie yang diunggah dicerminkan
 * (LiveSelfieCapture), sedangkan embedding live dihitung dari frame mentah,
 * jadi selfie lama dibalik lagi sebelum dianalisis.
 */
export const STORED_SELFIE_IS_MIRRORED = true;
/** Foto per karyawan yang dijadikan kandidat (terbaru dulu). */
export const FACE_BACKFILL_MAX_PHOTOS_PER_EMPLOYEE =
    FACE_MAX_EMBEDDINGS_PER_EMPLOYEE;
/** Total foto per sekali jalan; sisanya diambil pada jalan berikutnya. */
export const FACE_BACKFILL_MAX_TOTAL_PHOTOS = 1000;
/** Item maksimum per permintaan simpan (satu karyawan tidak dipecah antar batch). */
export const FACE_BACKFILL_MAX_BATCH_ITEMS = 50;
/** Baris absen terbaru yang dipindai untuk mencari kandidat. */
export const FACE_BACKFILL_SCAN_LIMIT = 8000;
/** Kurang dari ini (referensi lama + baru), saringan konsistensi tidak berlaku. */
export const FACE_BACKFILL_MIN_SET_FOR_CONSISTENCY = 3;

/**
 * Batas permintaan saran per IP. Beberapa tablet bisa berbagi satu IP (NAT
 * pabrik), masing-masing memanggil sekitar 1x/detik saat ada wajah.
 */
export const FACE_SUGGEST_RATE_LIMIT = 240;
export const FACE_SUGGEST_RATE_WINDOW_MS = 60_000;

/** Ukuran crop wajah yang diselaraskan (masukan SFace). */
export const FACE_ALIGN_SIZE = 112;

/**
 * Titik tujuan alignment 5 landmark (mata kanan, mata kiri, ujung hidung,
 * sudut mulut kanan, sudut mulut kiri) pada crop 112x112.
 * Sumber: opencv modules/objdetect/src/face_recognize.cpp,
 * FaceRecognizerSFImpl::getSimilarityTransformMatrix (`dst` dan `dst_mean`).
 */
export const SFACE_ALIGN_TEMPLATE: ReadonlyArray<readonly [number, number]> = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

/** `dst_mean` konstan dari sumber OpenCV yang sama. */
export const SFACE_ALIGN_TEMPLATE_MEAN: readonly [number, number] = [
    56.0262, 71.9008,
];

/** Ukuran masukan statis YuNet 2023mar: tensor [1,3,640,640] (dibaca dari metadata ONNX). */
export const YUNET_INPUT_SIZE = 640;

/** Stride kepala deteksi YuNet (urutan keluaran cls_/obj_/bbox_/kps_ 8,16,32). */
export const YUNET_STRIDES: readonly number[] = [8, 16, 32];

/**
 * Ambang skor dan NMS bawaan OpenCV FaceDetectorYN (face.hpp:
 * score_threshold = 0.9, nms_threshold = 0.3).
 */
export const YUNET_SCORE_THRESHOLD = 0.9;
export const YUNET_NMS_THRESHOLD = 0.3;
export const YUNET_TOP_K = 5000;

/**
 * Sisi terpanjang frame saat dideteksi. YuNet hanya andal untuk wajah sekitar
 * 10-300 px (README opencv_zoo), sedangkan wajah di kiosk bisa memenuhi frame;
 * frame diperkecil dulu, alignment tetap memakai frame resolusi penuh.
 */
export const FACE_DETECT_MAX_SIDE = 320;
