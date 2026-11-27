cmake_minimum_required(VERSION 3.20)
project(echo_gestion_cpp LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_SOURCE_DIR}/bin")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_SOURCE_DIR}/bin")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_SOURCE_DIR}/bin")

if(WIN32)
    set(WV2_DIR "${CMAKE_SOURCE_DIR}/third_party/webview2/build/native")
    add_executable(echo_gestion WIN32
        shell/main.cpp
        shell/app.rc
    )
    set_target_properties(echo_gestion PROPERTIES
        OUTPUT_NAME "Echo Gestion"
    )
    target_include_directories(echo_gestion PRIVATE
        "${WV2_DIR}/include"
    )
    target_link_libraries(echo_gestion PRIVATE
        "${WV2_DIR}/x64/WebView2LoaderStatic.lib"
        dwmapi
        ole32
        shell32
        shlwapi
        user32
        gdi32
        ws2_32
    )
    target_compile_definitions(echo_gestion PRIVATE
        UNICODE
        _UNICODE
        _WIN32_WINNT=0x0A00
        NOMINMAX
        WIN32_LEAN_AND_MEAN
    )
endif()
