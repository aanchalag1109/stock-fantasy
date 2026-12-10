    <footer>
        <div class="container">
            <div class="row">
                <div class="col-lg-4 mb-4">
                    <a class="brand-logo mb-3" href="/"><img class="logo-light" src="/img/logo-full.png" alt="ProbTrade" width="160" height="36"><img class="logo-dark" src="/img/logo-full-white.png" alt="ProbTrade" width="160" height="36"></a>
                    <p class="text-muted small">Master the art of fantasy trading with skill based protocol. No real money risk, test your pure strategy and big rewards.</p>
                    <div class="d-flex gap-3">
                        <a href="https://www.instagram.com/probtrade" target="_blank" rel="noopener noreferrer"><i class="fab fa-instagram fs-5"></i></a>
                        <a href="https://www.tiktok.com/@probtrade" target="_blank" rel="noopener noreferrer"><i class="fab fa-tiktok fs-5"></i></a>
                        <a href="https://www.facebook.com/share/1Cry7jDXBg/" target="_blank" rel="noopener noreferrer"><i class="fab fa-facebook fs-5"></i></a>
                        <a href="https://youtube.com/@probtrade" target="_blank" rel="noopener noreferrer"><i class="fab fa-youtube fs-5"></i></a>
                        <a href="https://t.me/ProbTradeOfficial" target="_blank" rel="noopener noreferrer"><i class="fab fa-telegram fs-5"></i></a>
                    </div>
                </div>
                <div class="col-lg-2 col-6 mb-4">
                    <h5>Quick Links</h5>
                    <a href="/">Home</a>
                    <a href="how-it-works">How it Works</a>
                    <a href="about">About Us</a>
                    <a href="contact">Contact Us</a>
                    <a href="mailto:contact@probtrade.com">contact@probtrade.com</a>
                </div>
                <div class="col-lg-2 col-6 mb-4">
                    <h5>Legal</h5>
                    <a href="terms">Terms & Conditions</a>
                    <a href="privacy">Privacy Policy</a>
                    <a href="payment">Payment Policy</a>
                </div>
                <div class="col-lg-4 mb-4">
                    <h5>Download App</h5>
                    <a href="https://probtrade.com/admin/public/prob.apk" class="btn btn-primary-custom">
                        <i class="fas fa-download me-2"></i>Download App
                    </a>
                </div>
            </div>
            <hr class="my-4">
            <div class="row align-items-center text-muted small">
                <div class="col-md-6 text-center text-md-start">
                    © <?php echo date("Y"); ?> ProbTrade. All rights reserved.
                </div>
                <div class="col-md-6 text-center text-md-end mt-2 mt-md-0">
                    <i class="fas fa-lock me-1"></i> 100% Secure &nbsp;
                    <i class="fas fa-bolt me-1"></i> Instant Withdrawals
                </div>
            </div>
        </div>
    </footer>

    <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js"></script>
    <script>
    (function(){
        var root=document.documentElement;
        function apply(t){root.setAttribute('data-theme',t);root.setAttribute('data-bs-theme',t);}
        document.querySelectorAll('[data-theme-toggle]').forEach(function(b){
            b.addEventListener('click',function(){
                var t=root.getAttribute('data-theme')==='dark'?'light':'dark';
                apply(t);try{localStorage.setItem('pt-theme',t);}catch(e){}
            });
        });
        if(window.matchMedia){
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(e){
                var saved=null;try{saved=localStorage.getItem('pt-theme');}catch(x){}
                if(!saved)apply(e.matches?'dark':'light');
            });
        }
    })();
    </script>
</body>
</html>
