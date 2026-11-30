param(
    [string]$Sdk = 'E:\SDK AS',
    [string]$Jdk = 'E:\andriod studio\jbr'
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$work = Join-Path $project 'Temp\apk-build'
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$keytool = Join-Path $Jdk 'bin\keytool.exe'
$androidJar = Join-Path $Sdk 'platforms\android-37.0\android.jar'
$tools = Join-Path $Sdk 'build-tools\36.0.0'
$source = Join-Path $project 'app\src\main'
$classes = Join-Path $work 'classes'
$resources = Join-Path $work 'resources.zip'
$manifest = Join-Path $work 'AndroidManifest.xml'
$dex = Join-Path $work 'classes.dex'
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$keystore = Join-Path $work 'debug.keystore'
$apk = Join-Path $project 'Framegen-Android-0.21.0-alpha.apk'

function Invoke-BuildTool([string]$tool, [string[]]$arguments) {
    & $tool @arguments
    if ($LASTEXITCODE -ne 0) { throw "$tool exited with code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Path $classes -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dependencies = Join-Path $project 'Temp'
$maven = 'https://dl.google.com/dl/android/maven2/androidx'
function Get-Dependency([string]$relativePath) {
    $name = $relativePath.Split('/')[-1]
    $path = Join-Path $dependencies $name
    if (!(Test-Path -LiteralPath $path)) {
        Invoke-WebRequest -Uri "$maven/$relativePath" -OutFile "$path.part" -TimeoutSec 30
        Move-Item -LiteralPath "$path.part" -Destination $path
    }
    return $path
}
function Get-AarClasses([string]$relativePath, [string]$name) {
    $jar = Join-Path $work $name
    $archive = [System.IO.Compression.ZipFile]::OpenRead((Get-Dependency $relativePath))
    try {
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry('classes.jar'), $jar, $true)
    } finally {
        $archive.Dispose()
    }
    return $jar
}
$webkitJar = Get-AarClasses 'webkit/webkit/1.9.0/webkit-1.9.0.aar' 'webkit.jar'
$coreJar = Get-AarClasses 'core/core/1.1.0/core-1.1.0.aar' 'androidx-core.jar'
$annotationJar = Get-Dependency 'annotation/annotation/1.2.0/annotation-1.2.0.jar'
$classpath = ($androidJar, $webkitJar, $coreJar, $annotationJar) -join [IO.Path]::PathSeparator
$rawManifest = Get-Content -Raw -LiteralPath (Join-Path $source 'AndroidManifest.xml')
$rawManifest.Replace('<manifest ', '<manifest package="app.framegen.android" ') |
    Set-Content -LiteralPath $manifest -Encoding utf8

Invoke-BuildTool "$tools\aapt2.exe" @('compile', '--dir', "$source\res", '-o', $resources)
Invoke-BuildTool "$tools\aapt2.exe" @(
    'link', '-I', $androidJar, '--manifest', $manifest, '-A', "$source\assets",
    '--min-sdk-version', '29', '--target-sdk-version', '36',
    '--version-code', '21', '--version-name', '0.21.0-alpha', '-o', $unsigned,
    '--auto-add-overlay', '-R', $resources
)
$sources = @(Get-ChildItem -LiteralPath "$source\java" -Recurse -Filter '*.java' -File |
    ForEach-Object FullName)
Invoke-BuildTool $javac (@(
    '--release', '11', '-encoding', 'UTF-8', '-classpath', $classpath,
    '-d', $classes
) + $sources)
$bytecode = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' -File |
    ForEach-Object FullName)
Invoke-BuildTool $java (@(
    '-cp', "$tools\lib\d8.jar", 'com.android.tools.r8.D8',
    '--min-api', '29', '--lib', $androidJar, '--output', $work, $webkitJar, $coreJar, $annotationJar
) + $bytecode)

$archive = [System.IO.Compression.ZipFile]::Open($unsigned, 'Update')
try {
    # AAPT2 on Windows can put backslashes in nested asset entries.
    $windowsEntries = @($archive.Entries | Where-Object { $_.FullName.Contains('\') })
    foreach ($entry in $windowsEntries) {
        $replacement = $archive.CreateEntry($entry.FullName.Replace('\', '/'))
        $inputStream = $entry.Open()
        $outputStream = $replacement.Open()
        try {
            $inputStream.CopyTo($outputStream)
        } finally {
            $outputStream.Dispose()
            $inputStream.Dispose()
        }
        $entry.Delete()
    }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $archive, $dex, 'classes.dex'
    ) | Out-Null
    foreach ($notice in Get-ChildItem -LiteralPath "$source\resources\META-INF" -File) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $notice.FullName, "META-INF/$($notice.Name)"
        ) | Out-Null
    }
} finally {
    $archive.Dispose()
}

Invoke-BuildTool "$tools\zipalign.exe" @('-f', '4', $unsigned, $aligned)
if (!(Test-Path -LiteralPath $keystore)) {
    Invoke-BuildTool $keytool @(
        '-genkeypair', '-keystore', $keystore, '-storepass', 'android', '-keypass', 'android',
        '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048',
        '-validity', '10000', '-dname', 'CN=Android Debug,O=Android,C=US'
    )
}
Invoke-BuildTool $java @(
    '-jar', "$tools\lib\apksigner.jar", 'sign', '--ks', $keystore,
    '--ks-pass', 'pass:android', '--v4-signing-enabled', 'false', '--out', $apk, $aligned
)
Invoke-BuildTool $java @('-jar', "$tools\lib\apksigner.jar", 'verify', '--verbose', $apk)
Get-Item -LiteralPath $apk | Select-Object Name, Length
