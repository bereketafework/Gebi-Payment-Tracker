package et.gebi.app.ui.components

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.core.Times
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.parser.model.TxFlags
import et.gebi.app.ui.theme.AmountStyle
import et.gebi.app.ui.theme.GebiTheme

// ---- labels ------------------------------------------------------------------------------------------
@StringRes
fun verificationLabel(status: String): Int = when (status) {
    "VERIFIED" -> R.string.v_VERIFIED
    "MISMATCH" -> R.string.v_MISMATCH
    "NOT_FOUND" -> R.string.v_NOT_FOUND
    "UNREACHABLE" -> R.string.v_UNREACHABLE
    "UNSUPPORTED" -> R.string.v_UNSUPPORTED
    "SKIPPED" -> R.string.v_SKIPPED
    "ERROR" -> R.string.v_ERROR
    else -> R.string.v_PENDING
}

@StringRes
fun flagLabel(flag: String): Int? = when (flag) {
    TxFlags.SPOOF_SUSPECT -> R.string.flag_SPOOF_SUSPECT
    TxFlags.UNKNOWN_FORMAT -> R.string.flag_UNKNOWN_FORMAT
    TxFlags.LATE_CAPTURE -> R.string.flag_LATE_CAPTURE
    TxFlags.DUPLICATE_REFERENCE -> R.string.flag_DUPLICATE_REFERENCE
    TxFlags.AMOUNT_MISMATCH -> R.string.flag_AMOUNT_MISMATCH
    TxFlags.ACCOUNT_MISMATCH -> R.string.flag_ACCOUNT_MISMATCH
    else -> null
}

@StringRes
fun roleLabel(role: String): Int = when (role) {
    "OWNER" -> R.string.role_OWNER
    "MANAGER" -> R.string.role_MANAGER
    "CASHIER" -> R.string.role_CASHIER
    else -> R.string.role_VIEWER
}

val ROLES = listOf("OWNER", "MANAGER", "CASHIER", "VIEWER")

// ---- scaffolding ---------------------------------------------------------------------------------------
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScreenScaffold(
    title: String,
    onBack: (() -> Unit)? = null,
    snackbar: SnackbarHostState? = null,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable (PaddingValues) -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    if (onBack != null) IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back))
                    }
                },
                actions = actions,
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
            )
        },
        snackbarHost = { snackbar?.let { SnackbarHost(it) } },
        containerColor = MaterialTheme.colorScheme.background,
        content = content
    )
}

@Composable
fun SectionCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        shape = MaterialTheme.shapes.medium
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (title != null) Text(title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
            content()
        }
    }
}

@Composable
fun Pill(text: String, container: Color, content: Color, modifier: Modifier = Modifier) {
    Surface(color = container, contentColor = content, shape = RoundedCornerShape(50), modifier = modifier) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
            maxLines = 1
        )
    }
}

@Composable
fun VerificationBadge(status: String) {
    val c = GebiTheme.colors
    val (bg, fg) = when (status) {
        "VERIFIED" -> c.successContainer to c.success
        "MISMATCH", "NOT_FOUND" -> c.dangerContainer to c.danger
        "PENDING" -> c.neutralContainer to MaterialTheme.colorScheme.onSurfaceVariant
        else -> c.warningContainer to c.warning
    }
    val prefix = if (status == "VERIFIED") "✓ " else ""
    Pill(prefix + stringResource(verificationLabel(status)), bg, fg)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FlagPills(flags: Set<String>) {
    if (flags.isEmpty()) return
    val c = GebiTheme.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        flags.sorted().forEach { f ->
            val label = flagLabel(f) ?: return@forEach
            val danger = f == TxFlags.SPOOF_SUSPECT || f == TxFlags.DUPLICATE_REFERENCE || f == TxFlags.AMOUNT_MISMATCH || f == TxFlags.ACCOUNT_MISMATCH
            Pill(
                (if (danger) "⚠ " else "") + stringResource(label),
                if (danger) c.dangerContainer else c.warningContainer,
                if (danger) c.danger else c.warning
            )
        }
    }
}

/** Red, impossible-to-miss warning shown for SPOOF_SUSPECT transactions. */
@Composable
fun SpoofWarning(modifier: Modifier = Modifier) {
    val c = GebiTheme.colors
    Surface(color = c.danger, contentColor = Color.White, shape = MaterialTheme.shapes.small, modifier = modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Warning, contentDescription = null)
            Spacer(Modifier.width(10.dp))
            Text(stringResource(R.string.spoof_warning), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
fun AmountText(direction: String, amount: String, currency: String, modifier: Modifier = Modifier, big: Boolean = false) {
    val c = GebiTheme.colors
    Text(
        Money.signed(direction, amount, currency),
        style = if (big) MaterialTheme.typography.displaySmall else AmountStyle,
        color = if (direction == "DEBIT") c.debit else c.credit,
        modifier = modifier,
        maxLines = 1
    )
}

@Composable
fun ProviderAvatar(name: String, direction: String) {
    val c = GebiTheme.colors
    Box(
        Modifier
            .size(42.dp)
            .background(if (direction == "DEBIT") c.debitContainer else c.creditContainer, CircleShape),
        contentAlignment = Alignment.Center
    ) {
        Text(
            name.filter { it.isLetterOrDigit() }.take(3).uppercase(),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = if (direction == "DEBIT") c.debit else c.credit
        )
    }
}

/** People-friendly name of a bank verification check (server check ids). */
@Composable
fun checkLabel(name: String): String = when (name) {
    "STATUS_COMPLETED" -> stringResource(R.string.check_status)
    "AMOUNT_MATCH" -> stringResource(R.string.check_amount)
    "RECEIVER_ACCOUNT_MATCH" -> stringResource(R.string.check_receiver)
    "DATE_WINDOW" -> stringResource(R.string.check_date)
    "REFERENCE_UNUSED" -> stringResource(R.string.check_reference)
    else -> name.replace('_', ' ').lowercase().replaceFirstChar { it.uppercase() }
}

@Composable
fun TransactionRow(tx: TransactionEntity, ethiopian: Boolean, amharic: Boolean, onClick: () -> Unit) {
    val spoof = TxFlags.SPOOF_SUSPECT in tx.flagSet
    val c = GebiTheme.colors
    Card(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = if (spoof) c.dangerContainer else MaterialTheme.colorScheme.surfaceContainer),
        shape = MaterialTheme.shapes.medium
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ProviderAvatar(tx.providerShortName ?: tx.providerName, tx.direction)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        if (tx.type == "AIRTIME") stringResource(R.string.airtime_for, tx.counterparty ?: "—") else tx.counterparty ?: tx.providerName,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = if (tx.seen) FontWeight.Normal else FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        listOfNotNull(tx.providerShortName ?: tx.providerName, Times.formatMillis(tx.occurredAtMillis, ethiopian, amharic))
                            .joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1
                    )
                }
                Spacer(Modifier.width(8.dp))
                AmountText(tx.direction, tx.amount, tx.currency)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                VerificationBadge(tx.verificationStatus)
                if (tx.shopName != null) Pill(tx.shopName, c.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                when (tx.uploadState) {
                    TransactionEntity.UPLOAD_PENDING, TransactionEntity.UPLOAD_UPLOADING ->
                        Pill(stringResource(R.string.pending_upload), c.warningContainer, c.warning)
                    TransactionEntity.UPLOAD_FAILED -> Pill(stringResource(R.string.upload_failed), c.dangerContainer, c.danger)
                    // Captured but never sent: a bank kept on this phone, or capture without a shop.
                    TransactionEntity.UPLOAD_NOT_REQUIRED -> if (tx.origin == TransactionEntity.ORIGIN_CAPTURED) {
                        Pill(stringResource(R.string.local_only), c.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                if (!tx.reference.isNullOrBlank()) {
                    Text(
                        tx.reference,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                        textAlign = TextAlign.End
                    )
                }
            }
            FlagPills(tx.flagSet)
            if (spoof) SpoofWarning()
        }
    }
}

@Composable
fun EmptyState(icon: ImageVector, title: String, desc: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Column(
        modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(icon, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.primary.copy(alpha = 0.6f))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(desc, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        action?.invoke()
    }
}

@Composable
fun ErrorBanner(message: String, onRetry: (() -> Unit)? = null) {
    val c = GebiTheme.colors
    Surface(color = c.dangerContainer, contentColor = c.danger, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(message, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            if (onRetry != null) TextButton(onClick = onRetry) { Text(stringResource(R.string.retry)) }
        }
    }
}

@Composable
fun LoadingButton(text: String, loading: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !loading, modifier = modifier.height(52.dp), shape = MaterialTheme.shapes.small) {
        if (loading) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
        else Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

@Composable
fun SwitchRow(title: String, checked: Boolean, subtitle: String? = null, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled) { onChange(!checked) }.padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = onChange, enabled = enabled)
    }
}

@Composable
fun InfoRow(label: String, value: String?, modifier: Modifier = Modifier, valueColor: Color = Color.Unspecified, hidden: Boolean = false) {
    Row(modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, Modifier.width(120.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            if (hidden) "•••• (" + stringResource(R.string.d_hidden) + ")" else value ?: "—",
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            color = if (hidden) MaterialTheme.colorScheme.onSurfaceVariant else valueColor
        )
    }
}

@Composable
fun TextInput(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    error: String? = null,
    singleLine: Boolean = true,
    minLines: Int = 1,
    trailing: @Composable (() -> Unit)? = null,
    enabled: Boolean = true
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        modifier = modifier.fillMaxWidth(),
        singleLine = singleLine,
        minLines = minLines,
        isError = error != null,
        supportingText = error?.let { { Text(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        trailingIcon = trailing,
        enabled = enabled,
        shape = MaterialTheme.shapes.small
    )
}

/** Read-only dropdown. [options] = (value, label). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChoiceField(label: String, options: List<Pair<String, String>>, selected: String?, modifier: Modifier = Modifier, onSelect: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }, modifier = modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = options.firstOrNull { it.first == selected }?.second ?: "",
            onValueChange = {},
            readOnly = true,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
            modifier = Modifier.menuAnchor(MenuAnchorType.PrimaryNotEditable).fillMaxWidth(),
            shape = MaterialTheme.shapes.small
        )
        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (value, text) ->
                DropdownMenuItem(text = { Text(text) }, onClick = { onSelect(value); expanded = false })
            }
        }
    }
}

@Composable
fun ConfirmDialog(title: String, text: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = { TextButton(onClick = { onDismiss(); onConfirm() }) { Text(confirm) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } }
    )
}

@Composable
fun CenteredLoading(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
}

@Composable
fun SpacerH(h: Int) = Spacer(Modifier.height(h.dp))
