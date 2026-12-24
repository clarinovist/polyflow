/** Pembaca header minimal: `Headers` bawaan maupun hasil `headers()` Next. */
type HeaderReader = { get(name: string): string | null | undefined };

/**
 * Alamat klien di belakang nginx, untuk rate limit saja. nginx MENIMPA
 * X-Real-IP, sedangkan X-Forwarded-For hanya ditambah di BELAKANG: elemen
 * awalnya berasal dari klien dan bisa dipalsukan.
 */
export function clientIpFromHeaders(
    headers: HeaderReader | null | undefined,
    fallback: string,
): string {
    return (
        headers?.get('x-real-ip')?.trim() ||
        headers?.get('x-forwarded-for')?.split(',').at(-1)?.trim() ||
        fallback
    );
}
