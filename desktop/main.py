import webview

def open_window(url='http://127.0.0.1:8000', gui=None):
    webview.settings['ALLOW_DOWNLOADS'] = True
    webview.create_window('Система покупки ЖД-билетов', url, width=1280, height=800, min_size=(640, 480))
    webview.start(gui=gui)


if __name__ == '__main__':
    open_window()
