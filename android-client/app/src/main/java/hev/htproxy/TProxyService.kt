package hev.htproxy

/**
 * Pont JNI officiel vers libhev-socks5-tunnel.so (hev-socks5-tunnel).
 * Placez libhev-socks5-tunnel.so dans app/src/main/jniLibs/{arm64-v8a,armeabi-v7a}/ avant compilation.
 */
object TProxyService {
    @Volatile
    private var nativeLoaded = false

    init {
        nativeLoaded = try {
            System.loadLibrary("hev-socks5-tunnel")
            true
        } catch (_: UnsatisfiedLinkError) {
            false
        }
    }

    fun isNativeAvailable(): Boolean = nativeLoaded

    @JvmStatic
    external fun TProxyStartService(configPath: String, fd: Int)

    @JvmStatic
    external fun TProxyStopService()

    @JvmStatic
    external fun TProxyGetStats(): LongArray?

    fun startTunnel(configPath: String, fd: Int) {
        if (!nativeLoaded) {
            throw UnsatisfiedLinkError(
                "Bibliothèque native libhev-socks5-tunnel.so introuvable dans app/src/main/jniLibs/"
            )
        }
        TProxyStartService(configPath, fd)
    }

    fun stopTunnel() {
        if (nativeLoaded) {
            runCatching { TProxyStopService() }
        }
    }

    fun getStats(): LongArray? =
        if (nativeLoaded) runCatching { TProxyGetStats() }.getOrNull() else null
}
