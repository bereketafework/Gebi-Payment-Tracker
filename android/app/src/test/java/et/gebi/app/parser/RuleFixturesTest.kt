package et.gebi.app.parser

import et.gebi.app.parser.model.ParsedTransaction
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import java.io.File

/**
 * Runs EVERY golden fixture in `rules/fixtures (every .json file)` against the Kotlin engine using the shared
 * bundle `rules/bundle/bundle.json`. The backend runs the same fixtures against the TypeScript engine.
 * Only keys present in `expect` are asserted; `expect: null` means "must not parse".
 */
@RunWith(Parameterized::class)
class RuleFixturesTest(
    private val name: String,
    private val case: JsonObject
) {

    @Test
    fun fixture() {
        val sender = case["sender"]!!.jsonPrimitive.content
        val body = case["body"]!!.jsonPrimitive.content
        val allowUnknown = case["allowUnknownSenderFallback"]?.jsonPrimitive?.booleanOrNull ?: false
        val result = engine.parse(sender, body, allowUnknownSenderFallback = allowUnknown)
        val expect = case["expect"]

        if (expect == null || expect is JsonNull) {
            assertNull("[$name] expected no parse but got $result", result)
            return
        }
        assertNotNull("[$name] expected a parse result but got null", result)
        val actual = actualFields(result!!)
        for ((key, expectedValue) in expect.jsonObject) {
            if (key == "flags") {
                val expectedFlags = expectedValue.jsonArray.map { it.jsonPrimitive.content }.toSortedSet()
                assertEquals("[$name] flags", expectedFlags, result.flags.toSortedSet())
                continue
            }
            assertTrue("[$name] unknown expect key '$key'", key in actual)
            val expectedString = if (expectedValue is JsonNull) null else expectedValue.jsonPrimitive.content
            assertEquals("[$name] $key", expectedString, actual[key])
        }
    }

    companion object {
        private val rulesDir: File by lazy {
            val prop = System.getProperty("gebi.rulesDir")
            val candidates = listOfNotNull(prop?.let(::File), File("../../rules"), File("../rules"))
            candidates.firstOrNull { File(it, "bundle/bundle.json").exists() }
                ?: error("rules directory not found (gebi.rulesDir=$prop)")
        }

        private val engine: RuleEngine by lazy {
            val warnings = mutableListOf<String>()
            RuleEngine.fromJson(File(rulesDir, "bundle/bundle.json").readText()) { warnings += it }.also {
                check(warnings.isEmpty()) { "Bundle has uncompilable regexes: $warnings" }
            }
        }

        fun actualFields(p: ParsedTransaction): Map<String, String?> = mapOf(
            "provider" to p.providerKey,
            "providerName" to p.providerName,
            "direction" to p.direction.name,
            "type" to p.type,
            "amount" to p.amountString,
            "currency" to p.currency,
            "counterparty" to p.counterparty,
            "counterpartyAccount" to p.counterpartyAccount,
            "accountSuffix" to p.accountSuffix,
            "balance" to p.balanceString,
            "reference" to p.reference,
            "receiptUrl" to p.receiptUrl,
            "reason" to p.reason,
            "fee" to p.feeString,
            "matchedBy" to p.matchedBy.name,
            "patternId" to p.patternId
        )

        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun cases(): List<Array<Any>> {
            val files = rulesDir.resolve("fixtures").listFiles { f -> f.extension == "json" }
                ?.sortedBy { it.name }
                .orEmpty()
            check(files.isNotEmpty()) { "No fixtures found in $rulesDir/fixtures" }
            return files.flatMap { file ->
                val array: JsonElement = Json.parseToJsonElement(file.readText())
                (array as JsonArray).map { el ->
                    val obj = el.jsonObject
                    arrayOf<Any>("${file.nameWithoutExtension}/${obj["id"]!!.jsonPrimitive.content}", obj)
                }
            }
        }
    }
}
