#Requires -Version 5
# 注意：本文件必须以「UTF-8 带 BOM」保存。
# 用途：把 Launcher.cs 的 HTTP 服务与 WebDAV 转发逻辑抽出来跑一遍，
#       在不受 WDAC 限制、不依赖外网的前提下验证响应完整性与转发协议。
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
if (-not (Test-Path $dist)) {
  Write-Host 'dist 目录不存在，请先运行前端构建后再自测。' -ForegroundColor Red
  exit 1
}

$code = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

public static class TestServer
{
    const string HealthPath = "/api/launcher";
    const string WebdavPath = "/api/webdav";
    const int MaxBodyBytes = 64 * 1024 * 1024;
    static readonly byte[] EmptyBody = new byte[0];

    static Dictionary<string, byte[]> Files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
    static TcpListener _listener;
    static volatile bool _running = true;
    public static string Url = "";

    public static int Start(string dir, int port)
    {
        foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
        {
            string rel = f.Substring(dir.Length).TrimStart('\\', '/').Replace('\\', '/');
            Files["/" + rel] = File.ReadAllBytes(f);
        }
        _listener = new TcpListener(IPAddress.Loopback, port);
        _listener.Start();
        Url = "http://127.0.0.1:" + port + "/";
        Thread t = new Thread(AcceptLoop);
        t.IsBackground = true;
        t.Start();
        return Files.Count;
    }
    public static void Stop()
    {
        _running = false;
        try { _listener.Stop(); } catch { }
    }

    private static void AcceptLoop()
    {
        while (_running)
        {
            TcpClient client;
            try { client = _listener.AcceptTcpClient(); }
            catch { return; }
            ThreadPool.QueueUserWorkItem(HandleClient, client);
        }
    }

    private static void HandleClient(object state)
    {
        TcpClient client = (TcpClient)state;
        try
        {
            client.NoDelay = true;
            client.LingerState = new LingerOption(true, 5);
            NetworkStream net = client.GetStream();
            net.ReadTimeout = 10000;
            net.WriteTimeout = 60000;

            string line = ReadLine(net);
            if (line == null || line.Length == 0) return;

            string[] parts = line.Split(' ');
            if (parts.Length < 2) return;
            string method = parts[0].ToUpperInvariant();

            Dictionary<string, string> headers = ReadHeaders(net);
            byte[] requestBody = ReadBody(net, headers);

            string path = parts[1];
            int q = path.IndexOf('?');
            if (q >= 0) path = path.Substring(0, q);
            path = Uri.UnescapeDataString(path);
            if (path.Length == 0 || path == "/") path = "/index.html";

            if (string.Equals(path, HealthPath, StringComparison.OrdinalIgnoreCase))
            {
                byte[] info = Encoding.UTF8.GetBytes(
                    "{\"app\":\"homework-tracker\",\"launcher\":1,\"webdav\":true}");
                WriteResponse(net, "200 OK", "application/json; charset=utf-8", info, method == "HEAD", null);
            }
            else if (string.Equals(path, WebdavPath, StringComparison.OrdinalIgnoreCase))
            {
                HandleWebdav(net, method, headers, requestBody);
            }
            else
            {
                string status;
                string mime;
                byte[] body;

                if (Files.TryGetValue(path, out body))
                {
                    status = "200 OK";
                    mime = MimeOf(path);
                }
                else if (Path.GetExtension(path).Length == 0)
                {
                    status = "200 OK";
                    mime = "text/html; charset=utf-8";
                    body = Files["/index.html"];
                }
                else
                {
                    status = "404 Not Found";
                    mime = "text/plain; charset=utf-8";
                    body = Encoding.UTF8.GetBytes("404 Not Found: " + path);
                }

                WriteResponse(net, status, mime, body, method == "HEAD", null);
            }

            try { client.Client.Shutdown(SocketShutdown.Both); } catch { }
        }
        catch { }
        finally
        {
            try { client.Close(); } catch { }
        }
    }
    private static Dictionary<string, string> ReadHeaders(Stream net)
    {
        Dictionary<string, string> headers =
            new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < 200; i++)
        {
            string h = ReadLine(net);
            if (h == null || h.Length == 0) break;
            int colon = h.IndexOf(':');
            if (colon <= 0) continue;
            string key = h.Substring(0, colon).Trim();
            string val = h.Substring(colon + 1).Trim();
            headers[key] = val;
        }
        return headers;
    }

    private static byte[] ReadBody(Stream net, Dictionary<string, string> headers)
    {
        string raw;
        int length;
        if (!headers.TryGetValue("Content-Length", out raw)) return EmptyBody;
        if (!int.TryParse(raw, out length) || length <= 0) return EmptyBody;
        if (length > MaxBodyBytes) length = MaxBodyBytes;

        byte[] body = new byte[length];
        int got = 0;
        while (got < length)
        {
            int n = net.Read(body, got, length - got);
            if (n <= 0) break;
            got += n;
        }
        if (got == length) return body;
        byte[] partial = new byte[got];
        Array.Copy(body, partial, got);
        return partial;
    }

    private static string ReadLine(Stream net)
    {
        StringBuilder sb = new StringBuilder(256);
        int prev = -1;
        for (int i = 0; i < 8192; i++)
        {
            int b = net.ReadByte();
            if (b < 0) return null;
            if (prev == '\r' && b == '\n') return sb.ToString(0, sb.Length - 1);
            sb.Append((char)b);
            prev = b;
        }
        return null;
    }

    private static void WriteResponse(Stream net, string status, string mime, byte[] body,
        bool headOnly, Dictionary<string, string> extra)
    {
        StringBuilder sb = new StringBuilder(256);
        sb.Append("HTTP/1.1 ").Append(status).Append("\r\n");
        sb.Append("Content-Type: ").Append(mime).Append("\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Accept-Ranges: none\r\n");
        sb.Append("Cache-Control: no-store\r\n");
        if (extra != null)
        {
            foreach (KeyValuePair<string, string> kv in extra)
            {
                string v = (kv.Value ?? "").Replace("\r", "").Replace("\n", "");
                sb.Append(kv.Key).Append(": ").Append(v).Append("\r\n");
            }
        }
        sb.Append("Connection: close\r\n\r\n");
        byte[] h = Encoding.ASCII.GetBytes(sb.ToString());
        net.Write(h, 0, h.Length);
        if (!headOnly)
        {
            int sent = 0;
            while (sent < body.Length)
            {
                int n = Math.Min(64 * 1024, body.Length - sent);
                net.Write(body, sent, n);
                sent += n;
            }
        }
        net.Flush();
    }
    private static void HandleWebdav(Stream net, string method,
        Dictionary<string, string> headers, byte[] requestBody)
    {
        if (method != "POST")
        {
            WebdavError(net, "405 Method Not Allowed", "转发接口只接受 POST 请求。");
            return;
        }

        string origin;
        if (headers.TryGetValue("Origin", out origin) && origin.Length > 0 &&
            !string.Equals(origin.TrimEnd('/'), Url.TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
        {
            WebdavError(net, "403 Forbidden", "请求来源不被允许。");
            return;
        }

        string davMethod;
        string encodedUrl;
        if (!headers.TryGetValue("X-Dav-Method", out davMethod) ||
            !headers.TryGetValue("X-Dav-Url", out encodedUrl))
        {
            WebdavError(net, "400 Bad Request", "缺少 X-Dav-Method 或 X-Dav-Url。");
            return;
        }

        string target;
        try { target = Encoding.UTF8.GetString(Convert.FromBase64String(encodedUrl)); }
        catch { WebdavError(net, "400 Bad Request", "X-Dav-Url 不是合法的 Base64。"); return; }

        Uri uri;
        if (!Uri.TryCreate(target, UriKind.Absolute, out uri) ||
            (uri.Scheme != "http" && uri.Scheme != "https"))
        {
            WebdavError(net, "400 Bad Request", "目标地址必须是 http 或 https。");
            return;
        }

        davMethod = davMethod.ToUpperInvariant();
        if (davMethod != "PUT" && davMethod != "GET" && davMethod != "PROPFIND" &&
            davMethod != "MKCOL" && davMethod != "DELETE" && davMethod != "HEAD")
        {
            WebdavError(net, "400 Bad Request", "不支持的 WebDAV 方法：" + davMethod);
            return;
        }

        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
            req.Method = davMethod;
            req.Timeout = 60000;
            req.ReadWriteTimeout = 120000;
            req.AllowAutoRedirect = true;
            req.KeepAlive = false;
            req.UserAgent = "HomeworkTracker/1.0";
            req.ServicePoint.Expect100Continue = false;

            string auth;
            if (headers.TryGetValue("X-Dav-Auth", out auth) && auth.Length > 0)
                req.Headers["Authorization"] = "Basic " + auth;

            string depth;
            if (headers.TryGetValue("X-Dav-Depth", out depth) && depth.Length > 0)
                req.Headers["Depth"] = depth;

            string davType;
            if (!headers.TryGetValue("X-Dav-Content-Type", out davType) || davType.Length == 0)
                davType = "application/octet-stream";

            if (davMethod == "PUT" || davMethod == "PROPFIND")
            {
                req.ContentType = davType;
                req.ContentLength = requestBody.Length;
                using (Stream up = req.GetRequestStream())
                {
                    up.Write(requestBody, 0, requestBody.Length);
                }
            }

            RelayWebdavResponse(net, req);
        }
        catch (Exception ex)
        {
            WebdavError(net, "502 Bad Gateway", "连接 WebDAV 服务器失败：" + ex.Message);
        }
    }

    private static void RelayWebdavResponse(Stream net, HttpWebRequest req)
    {
        HttpWebResponse resp = null;
        try
        {
            resp = (HttpWebResponse)req.GetResponse();
        }
        catch (WebException wex)
        {
            resp = wex.Response as HttpWebResponse;
            if (resp == null)
            {
                WebdavError(net, "502 Bad Gateway", "连接 WebDAV 服务器失败：" + wex.Message);
                return;
            }
        }

        using (resp)
        {
            byte[] payload;
            using (Stream down = resp.GetResponseStream())
            using (MemoryStream ms = new MemoryStream())
            {
                if (down != null) down.CopyTo(ms);
                payload = ms.ToArray();
            }

            string mime = resp.ContentType;
            if (string.IsNullOrEmpty(mime)) mime = "application/octet-stream";

            Dictionary<string, string> extra = new Dictionary<string, string>();
            extra["X-Dav-Status"] = ((int)resp.StatusCode).ToString();
            extra["X-Dav-Status-Text"] = resp.StatusDescription ?? "";

            WriteResponse(net, "200 OK", mime, payload, false, extra);
        }
    }

    private static void WebdavError(Stream net, string status, string message)
    {
        byte[] body = Encoding.UTF8.GetBytes(message);
        Dictionary<string, string> extra = new Dictionary<string, string>();
        extra["X-Dav-Status"] = "0";
        WriteResponse(net, status, "text/plain; charset=utf-8", body, false, extra);
    }

    private static string MimeOf(string path)
    {
        string ext = Path.GetExtension(path).ToLowerInvariant();
        switch (ext)
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg":
            case ".jpeg": return "image/jpeg";
            case ".ico": return "image/x-icon";
            case ".woff": return "font/woff";
            case ".woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }
}
'@

Add-Type -TypeDefinition $code -Language CSharp

$port = 17999
$count = [TestServer]::Start($dist, $port)
$base = "http://127.0.0.1:$port"
Write-Host "已装载 $count 个静态文件，测试服务监听 $base" -ForegroundColor Cyan

$pass = 0
$fail = 0

function Test-Ok {
  param([string]$Name, [bool]$Cond, [string]$Detail = '')
  if ($Cond) {
    Write-Host "  [通过] $Name" -ForegroundColor Green
    $script:pass++
  } else {
    Write-Host "  [失败] $Name $Detail" -ForegroundColor Red
    $script:fail++
  }
}

function Send-Raw {
  param(
    [string]$Method,
    [string]$Path,
    [hashtable]$Headers = @{},
    [string]$Body = ''
  )
  $req = [System.Net.HttpWebRequest]::Create("$base$Path")
  $req.Method = $Method
  $req.KeepAlive = $false
  $req.Timeout = 15000
  $req.AllowAutoRedirect = $false
  foreach ($k in $Headers.Keys) { $req.Headers[$k] = [string]$Headers[$k] }
  if ($Body.Length -gt 0) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
    $req.ContentLength = $bytes.Length
    $s = $req.GetRequestStream()
    $s.Write($bytes, 0, $bytes.Length)
    $s.Close()
  } elseif ($Method -eq 'POST') {
    $req.ContentLength = 0
    $req.GetRequestStream().Close()
  }
  $resp = $null
  try { $resp = $req.GetResponse() }
  catch [Net.WebException] { $resp = $_.Exception.Response }
  if ($null -eq $resp) { return $null }
  $reader = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  $text = $reader.ReadToEnd()
  $reader.Close()
  $result = [pscustomobject]@{
    Status  = [int]$resp.StatusCode
    DavCode = $resp.Headers['X-Dav-Status']
    Body    = $text
  }
  $resp.Close()
  return $result
}

try {
  Write-Host '静态资源完整性：' -ForegroundColor Cyan
  $paths = @('/', '/index.html')
  Get-ChildItem -Path (Join-Path $dist 'assets') -File -ErrorAction SilentlyContinue |
    ForEach-Object { $paths += "/assets/$($_.Name)" }

  foreach ($p in $paths) {
    $r = Invoke-WebRequest -Uri "$base$p" -UseBasicParsing -TimeoutSec 15
    $declared = [int]$r.Headers['Content-Length']
    $actual = $r.RawContentLength
    Test-Ok "$p 长度一致（$declared 字节）" ($declared -eq $actual -and $declared -gt 0) "声明 $declared，实收 $actual"
  }

  Write-Host '404 语义：' -ForegroundColor Cyan
  $r404 = Send-Raw -Method 'GET' -Path '/assets/nope.js'
  Test-Ok '缺失的 .js 返回真 404' ($r404.Status -eq 404) "实际 $($r404.Status)"

  $rSpa = Invoke-WebRequest -Uri "$base/settings" -UseBasicParsing -TimeoutSec 15
  Test-Ok '无扩展名路径回退 index.html' ($rSpa.StatusCode -eq 200 -and $rSpa.Content -match '<div id="root">')

  Write-Host '启动器探活：' -ForegroundColor Cyan
  $rHealth = Send-Raw -Method 'GET' -Path '/api/launcher'
  Test-Ok '/api/launcher 返回 200' ($rHealth.Status -eq 200) "实际 $($rHealth.Status)"
  Test-Ok '/api/launcher 声明支持 WebDAV' ($rHealth.Body -match '"webdav":true') $rHealth.Body

  Write-Host 'WebDAV 转发协议：' -ForegroundColor Cyan
  $rGet = Send-Raw -Method 'GET' -Path '/api/webdav'
  Test-Ok '非 POST 请求返回 405' ($rGet.Status -eq 405) "实际 $($rGet.Status)"
  Test-Ok '405 时 X-Dav-Status 为 0' ($rGet.DavCode -eq '0') "实际 $($rGet.DavCode)"

  $rNoMethod = Send-Raw -Method 'POST' -Path '/api/webdav'
  Test-Ok '缺少 X-Dav-Method 返回 400' ($rNoMethod.Status -eq 400) "实际 $($rNoMethod.Status)"
  Test-Ok '缺头时 X-Dav-Status 为 0' ($rNoMethod.DavCode -eq '0') "实际 $($rNoMethod.DavCode)"

  $badB64 = Send-Raw -Method 'POST' -Path '/api/webdav' -Headers @{
    'X-Dav-Method' = 'GET'; 'X-Dav-Url' = '!!!not-base64!!!'
  }
  Test-Ok '非法 Base64 目标地址返回 400' ($badB64.Status -eq 400) "实际 $($badB64.Status)"

  $fileUrl = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('file:///C:/windows/win.ini'))
  $badScheme = Send-Raw -Method 'POST' -Path '/api/webdav' -Headers @{
    'X-Dav-Method' = 'GET'; 'X-Dav-Url' = $fileUrl
  }
  Test-Ok '非 http/https 协议被拒（防 SSRF）' ($badScheme.Status -eq 400) "实际 $($badScheme.Status)"

  $okUrl = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('https://example.invalid/dav/'))
  $badMethod = Send-Raw -Method 'POST' -Path '/api/webdav' -Headers @{
    'X-Dav-Method' = 'TRACE'; 'X-Dav-Url' = $okUrl
  }
  Test-Ok '方法白名单外的请求返回 400' ($badMethod.Status -eq 400) "实际 $($badMethod.Status)"

  $badOrigin = Send-Raw -Method 'POST' -Path '/api/webdav' -Headers @{
    'X-Dav-Method' = 'GET'; 'X-Dav-Url' = $okUrl; 'Origin' = 'http://evil.example'
  }
  Test-Ok '跨源请求返回 403' ($badOrigin.Status -eq 403) "实际 $($badOrigin.Status)"

  $unreachable = Send-Raw -Method 'POST' -Path '/api/webdav' -Headers @{
    'X-Dav-Method' = 'GET'; 'X-Dav-Url' = $okUrl; 'Origin' = "$base/"
  }
  Test-Ok '无法连接目标服务器时返回 502' ($unreachable.Status -eq 502) "实际 $($unreachable.Status)"
}
finally {
  [TestServer]::Stop()
}

Write-Host ''
Write-Host "自测结束：通过 $pass 项，失败 $fail 项。" -ForegroundColor Cyan
if ($fail -gt 0) { exit 1 }
exit 0

