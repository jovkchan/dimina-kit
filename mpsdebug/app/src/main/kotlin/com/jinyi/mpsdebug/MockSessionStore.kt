package com.jinyi.mpsdebug

data class MockUser(
    val id: Long,
    val name: String,
    val workCode: String,
    val position: String,
    val departmentId: Long,
    val departmentNumber: String,
    val departmentName: String,
    val token: String,
    val userName: String = "",
    val avatar: String = "",
)

object MockSessionStore {
    private val mockUsers: List<MockUser> = listOf(
        MockUser(
            id = 10001,
            name = "张三",
            workCode = "OA_001",
            position = "OA管理员",
            departmentId = 20001,
            departmentNumber = "D001",
            departmentName = "信息部",
            token = "mock-token-zhangsan",
        ),
        MockUser(
            id = 10002,
            name = "李四",
            workCode = "ERP_002",
            position = "ERP计划员",
            departmentId = 20002,
            departmentNumber = "D002",
            departmentName = "计划部",
            token = "mock-token-lisi",
        ),
        MockUser(
            id = 10003,
            name = "王五",
            workCode = "MES_003",
            position = "MES车间主任",
            departmentId = 20003,
            departmentNumber = "D003",
            departmentName = "生产车间",
            token = "mock-token-wangwu",
        ),
    )

    @Volatile
    private var externalUser: MockUser? = null

    val users: List<MockUser>
        get() = listOfNotNull(externalUser) + mockUsers

    @Volatile
    var currentUser: MockUser = mockUsers.first()

    @Volatile
    var loggedIn: Boolean = true

    @Volatile
    var baseUrl: String = "http://mpsdebug.mock.local/"

    @Volatile
    var apiEnv: String = "debug"

    fun login(user: MockUser) {
        currentUser = user
        loggedIn = true
    }

    fun applyExternalUser(user: MockUser) {
        externalUser = user
        currentUser = user
        loggedIn = true
    }

    fun logout() {
        loggedIn = false
    }
}
