/**
 * Muat selfie absen lama sebagai bitmap lewat proxy same-origin (/api/images/...).
 * fetch -> blob -> ImageBitmap: blob same-origin tidak membuat canvas tainted,
 * dan bila rute suatu saat mengalihkan ke origin lain, gagalnya keras di sini
 * (bukan SecurityError diam-diam saat getImageData).
 */
export async function loadSelfieBitmap(url: string): Promise<ImageBitmap> {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) {
        throw new Error(`Foto gagal dimuat (${response.status})`);
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.startsWith('image/')) {
        throw new Error('Respons bukan gambar');
    }
    return createImageBitmap(await response.blob());
}
