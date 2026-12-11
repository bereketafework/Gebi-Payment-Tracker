package et.gebi.app.capture

/**
 * OEM-specific steps that keep the SMS receiver alive (see dontkillmyapp.com). Transsion phones (Tecno,
 * Infinix, itel) and Samsung dominate the Ethiopian market and are the most aggressive at killing apps;
 * there is no developer-side fix, so the onboarding walks the owner through these settings.
 */
object OemGuides {

    data class Guide(val brand: String, val steps: List<String>)

    private val TRANSSION_STEPS = listOf(
        "Settings → Battery (Battery Lab) → Power Saving Management For Apps → turn OFF for Gebi.",
        "Phone Master → Toolbox → Auto-start management → allow Gebi.",
        "Phone Master → Power Marathon / Power Boost → turn OFF (or exclude Gebi).",
        "Settings → Apps → Gebi → Battery → Unrestricted / No restrictions.",
        "Turn OFF 'Screen-off push block' and 'Screen-off sleep' if present.",
        "Open Recent apps, long-press (or swipe down on) Gebi and tap the lock icon."
    )

    private val GUIDES = mapOf(
        "TECNO" to Guide("Tecno (HiOS)", TRANSSION_STEPS),
        "INFINIX" to Guide("Infinix (XOS)", TRANSSION_STEPS + "XManager → Auto Start → allow Gebi."),
        "ITEL" to Guide(
            "itel",
            TRANSSION_STEPS + "On Android Go models keep Gebi locked in Recents; low-RAM phones stop background apps quickly."
        ),
        "SAMSUNG" to Guide(
            "Samsung (One UI)",
            listOf(
                "Settings → Apps → Gebi → Battery → Unrestricted.",
                "Settings → Battery → Background usage limits → Never sleeping apps → add Gebi.",
                "Turn OFF 'Put unused apps to sleep' and 'Auto-optimize daily' (Device care).",
                "Open Recent apps, tap the Gebi icon → 'Keep open'."
            )
        ),
        "XIAOMI" to Guide(
            "Xiaomi / Redmi / POCO (MIUI / HyperOS)",
            listOf(
                "Settings → Apps → Manage apps → Gebi → Autostart → ON.",
                "Settings → Apps → Gebi → Battery saver → No restrictions.",
                "Settings → Apps → Gebi → Other permissions → allow 'Show on lock screen' and SMS access.",
                "Lock Gebi in Recent apps (swipe down on the card → lock)."
            )
        ),
        "HUAWEI" to Guide(
            "Huawei / Honor (EMUI / MagicOS)",
            listOf(
                "Settings → Battery → App launch → Gebi → Manage manually: enable Auto-launch, Secondary launch, Run in background.",
                "Settings → Apps → Gebi → Battery → allow running in background.",
                "Huawei phones without Google services cannot receive push; Gebi falls back to SMS for alerts."
            )
        ),
        "OPPO" to Guide(
            "OPPO / Realme / OnePlus (ColorOS)",
            listOf(
                "Settings → Battery → Gebi → Allow background activity / Don't optimize.",
                "Settings → Apps → Auto launch → enable Gebi.",
                "Lock Gebi in Recent apps."
            )
        ),
        "VIVO" to Guide(
            "vivo (Funtouch / OriginOS)",
            listOf(
                "Settings → Battery → Background power consumption management → Gebi → Allow.",
                "i Manager → App manager → Autostart manager → enable Gebi.",
                "Lock Gebi in Recent apps."
            )
        )
    )

    private val GENERIC = Guide(
        "Android",
        listOf(
            "Settings → Apps → Gebi → Battery → Unrestricted (or 'Don't optimize').",
            "Allow Gebi to auto-start / run in background if your phone has such a setting.",
            "Lock Gebi in Recent apps so cleaners don't close it."
        )
    )

    fun guideFor(oem: String): Guide {
        val key = when (oem.uppercase()) {
            "REDMI", "POCO" -> "XIAOMI"
            "HONOR" -> "HUAWEI"
            "REALME", "ONEPLUS" -> "OPPO"
            else -> oem.uppercase()
        }
        return GUIDES[key] ?: GENERIC
    }

    /** Known auto-start / power-manager activities (package, class). The first one that resolves is offered. */
    fun autostartComponents(oem: String): List<Pair<String, String>> = when (oem.uppercase()) {
        "TECNO", "INFINIX", "ITEL" -> listOf(
            "com.transsion.phonemaster" to "com.cyin.himgr.autostart.AutoStartActivity",
            "com.transsion.phonemanager" to "com.itel.autobootmanager.activity.AutoBootMgrActivity"
        )
        "XIAOMI", "REDMI", "POCO" -> listOf(
            "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity"
        )
        "HUAWEI", "HONOR" -> listOf(
            "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity"
        )
        "OPPO", "REALME", "ONEPLUS" -> listOf(
            "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
            "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity"
        )
        "VIVO" -> listOf(
            "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
            "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
        )
        "SAMSUNG" -> listOf(
            "com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity",
            "com.samsung.android.sm" to "com.samsung.android.sm.battery.ui.BatteryActivity"
        )
        else -> emptyList()
    }
}
