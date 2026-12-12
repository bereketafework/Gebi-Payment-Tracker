package et.gebi.app.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import et.gebi.app.R
import et.gebi.app.notifications.Notifier
import et.gebi.app.ui.auth.AuthScreen
import et.gebi.app.ui.components.CenteredLoading
import et.gebi.app.ui.detail.TransactionDetailScreen
import et.gebi.app.ui.devices.DevicesScreen
import et.gebi.app.ui.expected.ExpectedScreen
import et.gebi.app.ui.feed.FeedScreen
import et.gebi.app.ui.lock.LockScreen
import et.gebi.app.ui.onboarding.OnboardingScreen
import et.gebi.app.ui.settings.BanksScreen
import et.gebi.app.ui.settings.SettingsScreen
import et.gebi.app.ui.shops.MemberRuleScreen
import et.gebi.app.ui.shops.ShopDetailScreen
import et.gebi.app.ui.shops.ShopSettingsScreen
import et.gebi.app.ui.shops.ShopsScreen
import et.gebi.app.ui.verify.VerifyScreen

object Routes {
    const val FEED = "feed"
    const val WAITING = "waiting"
    const val VERIFY = "verify"
    const val SHOPS = "shops"
    const val SETTINGS = "settings"
    const val TX = "tx/{id}"
    const val SHOP = "shop/{shopId}"
    const val SHOP_SETTINGS = "shop/{shopId}/settings"
    const val MEMBER_RULE = "shop/{shopId}/rule/{memberId}?name={name}"
    const val DEVICES = "devices"
    const val BANKS = "settings/banks"
    const val ONBOARDING = "onboarding"

    fun tx(id: Long) = "tx/$id"
    fun shop(id: String) = "shop/$id"
    fun shopSettings(id: String) = "shop/$id/settings"
    fun memberRule(shopId: String, memberId: String, name: String) =
        "shop/$shopId/rule/$memberId?name=" + android.net.Uri.encode(name)
}

private data class Tab(val route: String, val label: Int, val icon: ImageVector)

private val TABS = listOf(
    Tab(Routes.FEED, R.string.tab_feed, Icons.Filled.Home),
    Tab(Routes.WAITING, R.string.tab_waiting, Icons.Filled.DateRange),
    Tab(Routes.VERIFY, R.string.tab_verify, Icons.Filled.CheckCircle),
    Tab(Routes.SHOPS, R.string.tab_shops, Icons.Filled.ShoppingCart),
    Tab(Routes.SETTINGS, R.string.tab_settings, Icons.Filled.Settings)
)

@Composable
fun GebiRoot(vm: AppViewModel) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val loggedIn by vm.loggedIn.collectAsStateWithLifecycle()
    val locked by vm.locked.collectAsStateWithLifecycle()
    val p = prefs
    when {
        p == null -> CenteredLoading()
        !loggedIn -> AuthScreen()
        locked && p.appLockEnabled -> LockScreen(vm)
        !p.onboardingDone -> OnboardingScreen(onFinished = { vm.completeOnboarding() })
        else -> MainNav(vm)
    }
}

@Composable
private fun MainNav(vm: AppViewModel) {
    val nav = rememberNavController()
    val deepLink by vm.deepLink.collectAsStateWithLifecycle()
    LaunchedEffect(deepLink) {
        when (val d = deepLink) {
            is DeepLink.Transaction -> nav.navigate(Routes.tx(d.localId))
            is DeepLink.Route -> when (d.route) {
                Notifier.ROUTE_EXPECTED -> nav.navigateTab(Routes.WAITING)
                Notifier.ROUTE_INVITATIONS -> nav.navigateTab(Routes.SHOPS)
                Notifier.ROUTE_DEVICES -> nav.navigate(Routes.DEVICES)
                Notifier.ROUTE_SETTINGS -> nav.navigateTab(Routes.SETTINGS)
                else -> nav.navigateTab(Routes.FEED)
            }
            null -> Unit
        }
        if (deepLink != null) vm.consumeDeepLink()
    }

    val backStack by nav.currentBackStackEntryAsState()
    val current = backStack?.destination?.route
    val showBar = TABS.any { it.route == current }

    Scaffold(
        bottomBar = {
            if (showBar) NavigationBar {
                TABS.forEach { tab ->
                    NavigationBarItem(
                        selected = current == tab.route,
                        onClick = { nav.navigateTab(tab.route) },
                        icon = { Icon(tab.icon, contentDescription = null) },
                        label = { Text(stringResource(tab.label), maxLines = 1) }
                    )
                }
            }
        }
    ) { padding ->
        NavHost(nav, startDestination = Routes.FEED, modifier = Modifier.padding(bottom = padding.calculateBottomPadding())) {
            composable(Routes.FEED) {
                FeedScreen(
                    onOpen = { nav.navigate(Routes.tx(it)) },
                    onOpenInvitations = { nav.navigateTab(Routes.SHOPS) },
                    connection = vm.connection
                )
            }
            composable(Routes.WAITING) { ExpectedScreen() }
            composable(Routes.VERIFY) { VerifyScreen() }
            composable(Routes.SHOPS) { ShopsScreen(onOpenShop = { nav.navigate(Routes.shop(it)) }) }
            composable(Routes.SETTINGS) {
                SettingsScreen(
                    onOpenDevices = { nav.navigate(Routes.DEVICES) },
                    onOpenBanks = { nav.navigate(Routes.BANKS) },
                    onRerunOnboarding = { nav.navigate(Routes.ONBOARDING) }
                )
            }
            composable(Routes.TX, arguments = listOf(navArgument("id") { type = NavType.LongType })) {
                TransactionDetailScreen(onBack = { nav.popBackStack() })
            }
            composable(Routes.SHOP, arguments = listOf(navArgument("shopId") { type = NavType.StringType })) {
                ShopDetailScreen(
                    onBack = { nav.popBackStack() },
                    onOpenRule = { shopId, memberId, name -> nav.navigate(Routes.memberRule(shopId, memberId, name)) },
                    onOpenSettings = { nav.navigate(Routes.shopSettings(it)) },
                    onOpenDevices = { nav.navigate(Routes.DEVICES) }
                )
            }
            composable(Routes.SHOP_SETTINGS, arguments = listOf(navArgument("shopId") { type = NavType.StringType })) {
                ShopSettingsScreen(onBack = { nav.popBackStack() })
            }
            composable(
                Routes.MEMBER_RULE,
                arguments = listOf(
                    navArgument("shopId") { type = NavType.StringType },
                    navArgument("memberId") { type = NavType.StringType },
                    navArgument("name") { type = NavType.StringType; defaultValue = "" }
                )
            ) { MemberRuleScreen(onBack = { nav.popBackStack() }) }
            composable(Routes.DEVICES) { DevicesScreen(onBack = { nav.popBackStack() }) }
            composable(Routes.BANKS) { BanksScreen(onBack = { nav.popBackStack() }) }
            composable(Routes.ONBOARDING) { OnboardingScreen(onFinished = { nav.popBackStack() }) }
        }
    }
}

private fun NavHostController.navigateTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}
