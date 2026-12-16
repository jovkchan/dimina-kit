package com.jinyi.mpsdebug

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

class MainActivity : ComponentActivity() {
    companion object {
        const val EXTRA_WS_PORT = "ws_port"
        const val EXTRA_WS_TOKEN = "ws_token"
    }

    private var serverState by mutableStateOf<DebugServerState?>(null)
    private var mockUser by mutableStateOf(MockSessionStore.currentUser)
    private var loggedIn by mutableStateOf(MockSessionStore.loggedIn)
    private var lastApp by mutableStateOf<InstalledApp?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        DebugRuntime.attachActivity(this)
        DebugRuntime.uiListener = { refreshFromRuntime() }
        refreshFromRuntime()
        startServerFromIntent(intent)

        setContent {
            MaterialTheme {
                Scaffold(
                    modifier = Modifier.fillMaxSize(),
                    containerColor = Color(0xFFF5F5F5),
                ) { innerPadding ->
                    DebugScreen(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(innerPadding)
                            .verticalScroll(rememberScrollState())
                            .padding(16.dp),
                        serverState = serverState,
                        currentUser = mockUser,
                        loggedIn = loggedIn,
                        lastApp = lastApp,
                        onSelectUser = { user ->
                            MockSessionStore.login(user)
                            refreshFromRuntime()
                        },
                        onLogout = {
                            MockSessionStore.logout()
                            refreshFromRuntime()
                        },
                        onLogin = {
                            MockSessionStore.login(mockUser)
                            refreshFromRuntime()
                        },
                        onOpenApp = { app ->
                            DebugRuntime.openInstalledApp(this, app) { message ->
                                Toast.makeText(this, "进入小程序失败：$message", Toast.LENGTH_SHORT).show()
                            }
                        },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        startServerFromIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        DebugRuntime.attachActivity(this)
        refreshFromRuntime()
    }

    override fun onDestroy() {
        DebugRuntime.uiListener = null
        DebugRuntime.detachActivity(this)
        if (isFinishing) {
            DebugRuntime.stopServer()
        }
        super.onDestroy()
    }

    private fun startServerFromIntent(intent: Intent?) {
        val requestedPort = intent?.getIntExtra(EXTRA_WS_PORT, DebugRuntime.DEFAULT_WS_PORT)
            ?: DebugRuntime.DEFAULT_WS_PORT
        val providedToken = intent?.getStringExtra(EXTRA_WS_TOKEN)?.trim().orEmpty()
        val token = providedToken.ifEmpty {
            DebugRuntime.currentToken.ifEmpty { DebugRuntime.generateToken() }
        }
        serverState = DebugServerState("starting", 0, token)
        DebugRuntime.startServer(requestedPort, token) { nextState ->
            serverState = nextState
        }
    }

    private fun refreshFromRuntime() {
        lastApp = DebugRuntime.lastInstalled
        mockUser = MockSessionStore.currentUser
        loggedIn = MockSessionStore.loggedIn
    }
}

@Composable
private fun DebugScreen(
    modifier: Modifier,
    serverState: DebugServerState?,
    currentUser: MockUser,
    loggedIn: Boolean,
    lastApp: InstalledApp?,
    onSelectUser: (MockUser) -> Unit,
    onLogout: () -> Unit,
    onLogin: () -> Unit,
    onOpenApp: (InstalledApp) -> Unit,
) {
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "JYMPS Debug 底座",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
        )
        Text(
            text = "${Build.BRAND} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}) · ${Build.SUPPORTED_ABIS.firstOrNull().orEmpty()}",
            fontSize = 12.sp,
            color = Color(0xFF4E5969),
        )

        ServerCard(serverState)
        MockLoginCard(currentUser, loggedIn, onSelectUser, onLogout, onLogin)
        InstalledAppCard(lastApp, onOpenApp)
    }
}

@Composable
private fun ServerCard(state: DebugServerState?) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("WS 调试服务", fontWeight = FontWeight.Bold)
            when (state?.status) {
                "running" -> {
                    Text("状态：运行中")
                    Text("监听：127.0.0.1:${state.port}", fontFamily = FontFamily.Monospace)
                    Text("Token：${state.token}", fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Windows 端：adb forward tcp:<localPort> tcp:${state.port}，然后连接 ws://127.0.0.1:<localPort>",
                        fontSize = 12.sp,
                        color = Color(0xFF4E5969),
                    )
                }
                "error" -> Text(
                    "启动失败：${state.error}",
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 12.sp,
                )
                else -> Text("状态：启动中...")
            }
        }
    }
}

@Composable
private fun MockLoginCard(
    currentUser: MockUser,
    loggedIn: Boolean,
    onSelectUser: (MockUser) -> Unit,
    onLogout: () -> Unit,
    onLogin: () -> Unit,
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("模拟登录", fontWeight = FontWeight.Bold)
            Text(
                text = if (loggedIn) {
                    "当前已登录：${currentUser.name} (${currentUser.workCode})"
                } else {
                    "当前未登录（HostModule.getToken 将返回空）"
                },
                fontSize = 12.sp,
                color = Color(0xFF4E5969),
            )
            MockSessionStore.users.forEach { user ->
                val selected = loggedIn && user.id == currentUser.id
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onSelectUser(user) }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = selected,
                        onClick = { onSelectUser(user) },
                    )
                    Column(modifier = Modifier.padding(start = 4.dp)) {
                        Text("${user.name} · ${user.workCode}")
                        Text(
                            "${user.position} / ${user.departmentName}",
                            fontSize = 11.sp,
                            color = Color(0xFF4E5969),
                        )
                    }
                }
            }
            Row(modifier = Modifier.fillMaxWidth()) {
                Button(onClick = onLogout, enabled = loggedIn) { Text("模拟注销") }
                Spacer(Modifier.width(8.dp))
                Button(onClick = onLogin, enabled = !loggedIn) { Text("模拟登录") }
            }
        }
    }
}

@Composable
private fun InstalledAppCard(app: InstalledApp?, onOpenApp: (InstalledApp) -> Unit) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("当前调试包", fontWeight = FontWeight.Bold)
            if (app == null) {
                Text("尚未安装调试包", fontSize = 12.sp, color = Color(0xFF4E5969))
            } else {
                Text("${app.name} (${app.appId})")
                Text(
                    "版本：${app.versionName} / ${app.versionCode} · 路径：${app.path}",
                    fontSize = 12.sp,
                    color = Color(0xFF4E5969),
                )
                if (app.buildId.isNotBlank()) {
                    Text(
                        "Build：${app.buildId}",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = Color(0xFF4E5969),
                    )
                }
                Button(
                    onClick = { onOpenApp(app) },
                    modifier = Modifier.padding(top = 8.dp),
                ) {
                    Text("进入小程序")
                }
            }
        }
    }
}
