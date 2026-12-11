package et.gebi.app.parser

import com.google.crypto.tink.subtle.Ed25519Sign
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Base64

/**
 * Ed25519 verification of signed rule bundles (contract §4.7: signature = base64 Ed25519 over the UTF-8 bundle
 * string; public key = base64 raw 32 bytes, as served by GET /rules/public-key).
 */
class BundleSignatureVerifierTest {

    private val b64 = Base64.getEncoder()
    private val keys = Ed25519Sign.KeyPair.newKeyPair()
    private val pub = b64.encodeToString(keys.publicKey)

    private val bundle: String by lazy {
        val dir = System.getProperty("gebi.rulesDir")?.let(::File) ?: File("../rules")
        File(dir, "bundle/bundle.json").readText()
    }

    private fun sign(text: String): String = b64.encodeToString(Ed25519Sign(keys.privateKey).sign(text.toByteArray(Charsets.UTF_8)))

    @Test
    fun `accepts a correctly signed bundle and it loads`() {
        val sig = sign(bundle)
        assertTrue(BundleSignatureVerifier.verify(bundle, sig, pub))
        assertNotNull(RuleEngine.fromJson(bundle) { })
    }

    @Test
    fun `rejects tampering, wrong keys and malformed input`() {
        val sig = sign(bundle)
        assertFalse(BundleSignatureVerifier.verify(bundle.replaceFirst("\"", "\" "), sig, pub))
        assertFalse(BundleSignatureVerifier.verify(bundle + "\n", sig, pub))
        val otherKey = b64.encodeToString(Ed25519Sign.KeyPair.newKeyPair().publicKey)
        assertFalse(BundleSignatureVerifier.verify(bundle, sig, otherKey))
        assertFalse(BundleSignatureVerifier.verify(bundle, "not-base64!!", pub))
        assertFalse(BundleSignatureVerifier.verify(bundle, sig, b64.encodeToString(ByteArray(31))))
        assertFalse(BundleSignatureVerifier.verify(bundle, b64.encodeToString(ByteArray(64)), pub))
    }

    @Test
    fun `signature covers non-ASCII text byte-exactly`() {
        val text = """{"note":"ብር 1,500 ተቀብለዋል"}"""
        assertTrue(BundleSignatureVerifier.verify(text, sign(text), pub))
    }
}
