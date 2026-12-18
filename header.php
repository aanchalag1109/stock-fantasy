<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ProbTrade — Fantasy Trading Contest App</title>
    <meta name="description" content="ProbTrade is a skill-based trading contest platform where you can practice, compete, and earn from the markets. No Capital, No Risk — just skills, strategy, and rewards.">
    <meta name="keywords" content="probtrade, stock trading, share market, investment, portfolio, NSE, BSE, trading platform">
    <meta name="robots" content="index, follow">
    <meta property="og:title" content="ProbTrade — Fantasy Trading Contest App">
    <meta property="og:description" content="ProbTrade is a skill-based trading contest platform where you can practice, compete, and earn from the markets. No Capital, No Risk — just skills, strategy, and rewards.">
    <meta property="og:type" content="website">
    <meta property="og:locale" content="en_IN">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="ProbTrade — Fantasy Trading Contest App">
    <meta name="twitter:description" content="ProbTrade is a skill-based trading contest platform where you can practice, compete, and earn from the markets. No Capital, No Risk — just skills, strategy, and rewards.">
  <link rel="icon" type="image/x-icon" href="/img/favicon.ico">

<!-- PNG favicons -->
<link rel="icon" type="image/png" sizes="16x16" href="/img/favicon-16x16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/img/favicon-32x32.png">

<!-- Android -->
<link rel="icon" type="image/png" sizes="192x192" href="/img/android-chrome-192x192.png">
<link rel="icon" type="image/png" sizes="512x512" href="/img/android-chrome-512x512.png">

<!-- Apple -->
<link rel="apple-touch-icon" sizes="180x180" href="/img/apple-touch-icon.png">
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet">
    <link href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" rel="stylesheet">
    <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&display=swap" rel="stylesheet">

<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '741022945501306');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=741022945501306&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->

    <script>
    (function(){try{var t=localStorage.getItem('pt-theme');if(!t){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}
    document.documentElement.setAttribute('data-theme',t);document.documentElement.setAttribute('data-bs-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();
    </script>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
        :root, [data-theme="light"] {
            --primary-blue: #2563EB;
            --primary-600: #1D4ED8;
            --bg: #F7F9FD;
            --bg-alt: #EEF3FC;
            --surface: #FFFFFF;
            --surface-2: #F1F5F9;
            --border: #E2E8F0;
            --dark-text: #0F172A;
            --gray-text: #64748B;
            --light-blue-bg: #EEF3FC;
            --nav-bg: rgba(255,255,255,.7);
            --shadow: 0 10px 30px rgba(15,23,42,.06);
            --glow: radial-gradient(60% 60% at 50% 0%, rgba(37,99,235,.18) 0%, rgba(37,99,235,0) 70%);
        }
        [data-theme="dark"] {
            --primary-blue: #3B82F6;
            --primary-600: #2563EB;
            --bg: #0B1120;
            --bg-alt: #0F172A;
            --surface: #131C31;
            --surface-2: #1A2540;
            --border: #1F2A44;
            --dark-text: #E8EEFB;
            --gray-text: #94A3B8;
            --light-blue-bg: #0F172A;
            --nav-bg: rgba(11,17,32,.7);
            --shadow: 0 10px 30px rgba(0,0,0,.35);
            --glow: radial-gradient(60% 60% at 50% 0%, rgba(59,130,246,.28) 0%, rgba(59,130,246,0) 70%);
        }
        html { scroll-behavior: smooth; }
        body {
            font-family: 'Inter', 'Poppins', sans-serif;
            background: var(--bg);
            color: var(--dark-text);
            overflow-x: hidden;
            transition: background .25s, color .25s;
        }
        .text-muted, .text-body-secondary { color: var(--gray-text) !important; }
        .text-dark { color: var(--dark-text) !important; }
        .text-primary-custom { color: var(--primary-blue); }
        .bg-light-blue { background-color: var(--bg-alt); }
        .bg-white { background-color: var(--bg) !important; }
        .bg-light { background-color: var(--surface-2) !important; }
        .fw-bold { font-weight: 700 !important; }
        h1, h2, h3, h4, h5 { letter-spacing: -0.02em; }
        .btn-primary-custom {
            background: var(--primary-blue);
            border: 1px solid var(--primary-blue);
            color: #fff;
            padding: 10px 26px;
            border-radius: 50px;
            font-weight: 600;
            transition: all .25s;
        }
        .btn-primary-custom:hover {
            background: var(--primary-600);
            color: #fff;
            transform: translateY(-2px);
            box-shadow: 0 8px 22px rgba(37,99,235,.35);
        }
        .btn-ghost {
            border: 1px solid var(--border);
            background: var(--surface);
            color: var(--dark-text);
            padding: 10px 26px;
            border-radius: 50px;
            font-weight: 600;
            transition: all .25s;
        }
        .btn-ghost:hover { border-color: var(--primary-blue); color: var(--primary-blue); }
        /* Nav */
        .navbar {
            padding: 12px 0; box-shadow: none;
            background: var(--nav-bg);
            -webkit-backdrop-filter: saturate(180%) blur(16px);
            backdrop-filter: saturate(180%) blur(16px);
            border-bottom: 1px solid var(--border);
        }
        @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
            .navbar { background: var(--surface); }
        }
        .navbar .container { position: relative; }
        .nav-pill {
            background: var(--nav-bg);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            border: 1px solid var(--border);
            border-radius: 50px;
            padding: 4px;
        }
        .nav-link {
            font-weight: 500;
            font-size: .92rem;
            color: var(--dark-text) !important;
            margin: 0 2px;
            padding: 8px 16px !important;
            border-radius: 50px;
        }
        .nav-link:hover { background: var(--surface-2); }
        .brand-logo { display: flex; align-items: center; gap: 10px; text-decoration: none; color: var(--dark-text); font-weight: 800; font-size: 1.3rem; letter-spacing: -0.03em; }
        .brand-logo img { height: 36px; width: auto; }
        .brand-logo .logo-dark { display: none; }
        [data-theme="dark"] .brand-logo .logo-light { display: none; }
        [data-theme="dark"] .brand-logo .logo-dark { display: block; }
        .theme-toggle {
            width: 40px; height: 40px; border-radius: 50%;
            border: 1px solid var(--border); background: var(--surface);
            color: var(--dark-text); display: inline-flex; align-items: center; justify-content: center;
            cursor: pointer; transition: all .2s;
        }
        .theme-toggle:hover { border-color: var(--primary-blue); color: var(--primary-blue); }
        .theme-toggle .fa-sun { display: none; }
        [data-theme="dark"] .theme-toggle .fa-sun { display: inline; }
        [data-theme="dark"] .theme-toggle .fa-moon { display: none; }
        .navbar-toggler { border-color: var(--border); }
        @media (max-width: 991px) {
            .navbar-collapse { background: var(--surface); border: 1px solid var(--border); border-radius: 20px; padding: 14px; margin-top: 10px; }
            .nav-pill { border: 0; background: transparent; padding: 0; }
        }
        /* Hero */
        .hero-section {
            position: relative;
            padding: 130px 0 40px;
            background: var(--glow), var(--bg);
            overflow: hidden;
        }
        .hero-section::before {
            content: ""; position: absolute; inset: 0; pointer-events: none;
            background-image: linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px);
            background-size: 56px 56px;
            opacity: .45;
            -webkit-mask-image: radial-gradient(70% 60% at 50% 20%, #000, transparent);
            mask-image: radial-gradient(70% 60% at 50% 20%, #000, transparent);
        }
        .hero-section > .container { position: relative; }
        .hero-badge {
            display: inline-flex; align-items: center; gap: 8px;
            border: 1px solid var(--border); background: var(--surface);
            border-radius: 50px; padding: 6px 16px; font-size: .82rem; font-weight: 500; color: var(--gray-text);
        }
        .hero-title { font-size: 2.5rem; line-height: 1.1; font-weight: 800; }
        @media (min-width: 768px) { .hero-title { font-size: 4rem; } }
        .hero-sub { font-size: 1.1rem; max-width: 640px; }
        /* Dashboard preview */
        .dash {
            background: var(--surface); border: 1px solid var(--border);
            border-radius: 24px; padding: 18px; box-shadow: var(--shadow), 0 40px 80px rgba(37,99,235,.15);
            text-align: left;
        }
        .dash-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; }
        .dash-bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--border); display: block; }
        .dash-bar .search { flex: 1; margin-left: 12px; background: var(--surface-2); border-radius: 10px; padding: 7px 14px; font-size: .78rem; color: var(--gray-text); }
        .stat {
            background: var(--surface-2); border: 1px solid var(--border);
            border-radius: 16px; padding: 14px 16px; height: 100%;
        }
        .stat small { color: var(--gray-text); font-size: .74rem; font-weight: 500; }
        .stat .v { font-size: 1.5rem; font-weight: 700; color: var(--primary-blue); line-height: 1.3; }
        .stat .d { font-size: .72rem; font-weight: 600; }
        .up { color: #16A34A; } .down { color: #EF4444; }
        .chart-box { background: var(--surface-2); border: 1px solid var(--border); border-radius: 16px; padding: 16px; height: 100%; }
        .bars { display: flex; align-items: flex-end; gap: 10px; height: 130px; }
        .bars span { flex: 1; border-radius: 8px 8px 0 0; background: linear-gradient(180deg, var(--primary-blue), rgba(59,130,246,.25)); }
        .lb-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: .8rem; }
        .lb-row:last-child { border-bottom: 0; }
        .lb-row .av { width: 28px; height: 28px; border-radius: 50%; background: var(--primary-blue); color: #fff; display: flex; align-items: center; justify-content: center; font-size: .65rem; font-weight: 700; }
        /* App mock (hero): ProbTrade sessions, contests, leaderboard */
        .app-mock { padding: 14px; }
        .am-panel { background: var(--surface-2); border: 1px solid var(--border); border-radius: 18px; height: 100%; overflow: hidden; font-size: .8rem; color: var(--dark-text); display: flex; flex-direction: column; }
        .am-pad { padding: 14px; }
        .am-head { background: linear-gradient(135deg, #2563EB, #1D4ED8); color: #fff; padding: 14px 16px 26px; }
        .am-brand { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: .95rem; }
        .am-brand img { height: 22px; width: auto; display: block; }
        .am-live { display: inline-flex; align-items: center; gap: 5px; background: #EF4444; color: #fff; font-weight: 700; font-size: .68rem; padding: 3px 8px; border-radius: 6px; }
        .am-live i { width: 6px; height: 6px; border-radius: 50%; background: #fff; display: block; }
        .am-title { font-size: 1.35rem; font-weight: 800; line-height: 1.1; }
        .am-head small { opacity: .85; font-size: .7rem; font-weight: 600; }
        .am-pool { font-size: 1.35rem; font-weight: 800; line-height: 1.1; }
        .am-body { background: var(--surface); border-radius: 18px 18px 0 0; margin-top: -14px; padding: 14px; position: relative; flex: 1; }
        .am-session { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border: 1px solid var(--border); border-radius: 12px; margin-bottom: 8px; background: var(--surface-2); }
        .am-session:last-child { margin-bottom: 0; }
        .am-session.active { border-color: var(--primary-blue); box-shadow: 0 0 0 3px rgba(37,99,235,.15); }
        .am-session b { display: block; font-size: .8rem; }
        .am-session small { color: var(--gray-text); font-size: .68rem; }
        .am-ic { width: 30px; height: 30px; border-radius: 9px; background: rgba(37,99,235,.12); color: var(--primary-blue); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .am-tag { font-size: .62rem; font-weight: 700; padding: 3px 7px; border-radius: 6px; background: rgba(100,116,139,.15); color: var(--gray-text); }
        .am-tag.live { background: rgba(22,163,74,.15); color: #16A34A; }
        .am-contest { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; }
        .am-contest b { font-weight: 700; }
        .am-chip { font-size: .62rem; font-weight: 700; padding: 2px 7px; border-radius: 6px; background: rgba(37,99,235,.12); color: var(--primary-blue); }
        .am-meta { color: var(--gray-text); font-size: .72rem; margin-top: 4px; }
        .am-meta b { color: var(--dark-text); }
        .am-contest .progress { height: 5px; }
        .am-join { background: var(--primary-blue); color: #fff; font-weight: 600; font-size: .7rem; padding: 4px 14px; border-radius: 50px; }
        .am-lb-h { display: flex; gap: 10px; color: var(--gray-text); font-size: .68rem; padding: 0 10px 6px; }
        .am-lb { display: flex; align-items: center; gap: 8px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 7px 10px; margin-bottom: 6px; font-size: .75rem; }
        .am-lb:last-child { margin-bottom: 0; }
        .am-lb.top { border-color: var(--primary-blue); box-shadow: 0 0 0 3px rgba(37,99,235,.15); }
        .am-lb .av { width: 24px; height: 24px; border-radius: 50%; background: var(--primary-blue); color: #fff; display: flex; align-items: center; justify-content: center; font-size: .58rem; font-weight: 700; flex-shrink: 0; }
        .am-rk { width: 16px; text-align: center; color: var(--gray-text); font-weight: 600; }
        .am-prize { width: 62px; text-align: right; }
        .am-you { margin-top: auto; background: rgba(37,99,235,.1); border: 1px dashed var(--primary-blue); border-radius: 12px; padding: 8px 10px; display: flex; align-items: center; gap: 8px; font-size: .75rem; }
        /* Sections / cards */
        .section-label { display: inline-block; font-size: .78rem; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--primary-blue); margin-bottom: 10px; }
        .phone-mockup { max-width: 500px; width: 100%; border-radius: 40px; }
        .custom-card {
            border: 1px solid var(--border);
            border-radius: 24px;
            background: var(--surface);
            box-shadow: var(--shadow);
            transition: transform .3s, border-color .3s;
            padding: 30px 24px;
            color: var(--dark-text);
        }
        .custom-card:hover { transform: translateY(-4px); border-color: var(--primary-blue); }
        .step-icon {
            width: 56px; height: 56px;
            background: rgba(37,99,235,.12);
            border-radius: 16px;
            display: flex; align-items: center; justify-content: center;
            color: var(--primary-blue); font-size: 1.4rem;
            margin: 0 auto 20px;
        }
        .step-arrow { display: none; color: var(--primary-blue); font-size: 1.5rem; margin-top: 50px; }
        @media (min-width: 992px) { .step-arrow { display: block; } }
        .market-card {
            background: var(--surface); border-radius: 24px; padding: 24px;
            box-shadow: var(--shadow); margin-bottom: 20px; border: 1px solid var(--border);
        }
        .prize-text { color: var(--primary-blue); font-size: 1.8rem; font-weight: 700; }
        .progress { height: 8px; border-radius: 10px; background: var(--surface-2); }
        .review-card { background: var(--surface); border: 1px solid var(--border); border-radius: 20px; padding: 25px; margin: 10px; }
        .user-avatar {
            width: 50px; height: 50px; border-radius: 50%;
            background: linear-gradient(135deg, #3B82F6, #1D4ED8); color: #fff;
            display: flex; align-items: center; justify-content: center; font-weight: bold; margin-right: 15px;
        }
        .stars { color: #FBBF24; font-size: .8rem; }
        .trust-stat { text-align: center; margin-top: 40px; }
        .trust-stat h4 { color: var(--primary-blue); font-weight: 700; }
        .trust-stat p { font-size: .85rem; color: var(--gray-text); }
        .cta-section { background: var(--glow), var(--bg-alt); padding: 90px 0; text-align: center; }
        .cta-box { background: linear-gradient(135deg, #2563EB, #1E3A8A); border-radius: 32px; padding: 60px 24px; color: #fff; }
        .cta-box .text-muted { color: rgba(255,255,255,.8) !important; }
        .cta-box .btn-light { border-radius: 50px; font-weight: 600; padding: 12px 30px; color: #1D4ED8; }
        footer { background-color: var(--bg-alt); border-top: 1px solid var(--border); padding: 60px 0 20px; font-size: .9rem; color: var(--dark-text); }
        footer h5 { font-weight: 600; margin-bottom: 20px; }
        footer a { color: var(--gray-text); text-decoration: none; display: block; margin-bottom: 10px; }
        footer a:hover { color: var(--primary-blue); }
        footer a.brand-logo { color: var(--dark-text); }
        footer a.btn-primary-custom, footer a.btn-primary-custom:hover { color: #fff; display: inline-block; }
        footer hr { border-color: var(--border); opacity: 1; }
        .app-badge { background: #6f42c1; color: #fff; padding: 10px 20px; border-radius: 8px; display: inline-flex; align-items: center; text-decoration: none !important; }
        .app-badge:hover { color: #fff; opacity: .9; }
        [data-theme="dark"] .badge.bg-success { background-color: rgba(22,163,74,.2) !important; }
        [data-theme="dark"] .custom-card[style*="gradient"] { background: var(--surface) !important; border-color: var(--border) !important; }
        [data-theme="dark"] .custom-card[style*="gradient"]:hover { border-color: var(--primary-blue) !important; }
        [data-theme="dark"] .carousel-control-prev-icon, [data-theme="dark"] .carousel-control-next-icon { filter: none !important; }
    </style>
    <meta name="google-site-verification" content="hcjo-c4aam2Q7RzXcs8GN4Ns9tW5nDEXWb6xs_BLfuE" />
<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '1898751777954581');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=1898751777954581&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->
</head>
<body>

    <nav class="navbar navbar-expand-lg fixed-top">
        <div class="container">
            <a class="brand-logo" href="/" aria-label="ProbTrade home">
                <img class="logo-light" src="/img/logo-full.png" alt="ProbTrade" width="160" height="36"><img class="logo-dark" src="/img/logo-full-white.png" alt="ProbTrade" width="160" height="36">
            </a>
            <div class="d-flex align-items-center gap-2 d-lg-none ms-auto me-2">
                <button type="button" class="theme-toggle" data-theme-toggle aria-label="Toggle dark / light theme"><i class="fas fa-moon"></i><i class="fas fa-sun"></i></button>
            </div>
            <button class="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav" aria-label="Menu">
                <span class="navbar-toggler-icon"></span>
            </button>
            <div class="collapse navbar-collapse" id="navbarNav">
                <div class="nav-pill mx-auto">
                    <ul class="navbar-nav">
                        <li class="nav-item"><a class="nav-link" href="/">Home</a></li>
                        <li class="nav-item"><a class="nav-link" href="how-it-works">How it Works</a></li>
                        <li class="nav-item"><a class="nav-link" href="about">About Us</a></li>
                        <li class="nav-item"><a class="nav-link" href="contact">Contact Us</a></li>
                    </ul>
                </div>
                <div class="d-flex align-items-center gap-2 mt-3 mt-lg-0">
                    <button type="button" class="theme-toggle d-none d-lg-inline-flex" data-theme-toggle aria-label="Toggle dark / light theme"><i class="fas fa-moon"></i><i class="fas fa-sun"></i></button>
                    <a href="https://probtrade.com/admin/public/prob.apk" class="btn btn-primary-custom">Download</a>
                </div>
            </div>
        </div>
    </nav>
